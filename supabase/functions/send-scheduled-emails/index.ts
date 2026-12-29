/** send-scheduled-emails: see handler.ts. `verify_jwt = false` in config.toml, CRON_SECRET as bearer. */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { sendCampaignEmail, type CampaignEmailRow } from '../_shared/campaignMailing.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { mailConfigured } from '../_shared/mail.ts';
import { sendMailing } from '../_shared/mailing.ts';
import { handleScheduled, type Claimed, type ScheduledRow } from './handler.ts';

serve((req) => {
  if (req.method === 'OPTIONS') return new Response('ok');
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  const must = async <T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data as T;
  };

  return handleScheduled(req, {
    cronSecret: Deno.env.get('CRON_SECRET') ?? '',
    mailConfigured,
    claim: () => must<Claimed[]>(db.rpc('claim_scheduled_emails', { p_limit: 1 })),
    mailing: (id) => must<ScheduledRow>(db.from('scheduled_emails').select('*').eq('id', id).single()),
    sendMailing: async (mailing) => sendMailing(db, await getSiteConfig(), mailing),
    finishMailing: async (id, outcome) => { await must(db.from('scheduled_emails').update(outcome).eq('id', id)); },
    sendCampaign: async (id) => {
      const row = await must<CampaignEmailRow>(db.from('campaign_emails').select('*').eq('id', id).single());
      await sendCampaignEmail(db, await getSiteConfig(), row);
    },
    failCampaign: async (id) => { await must(db.from('campaign_emails').update({ status: 'failed' }).eq('id', id)); },
  });
});
