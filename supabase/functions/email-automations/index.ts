/** email-automations: see handler.ts. `verify_jwt = false` in config.toml, CRON_SECRET as bearer. */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import type { PersonalizeDb } from '../_shared/emailPersonalize.ts';
import { mailConfigured, sendBatch } from '../_shared/mail.ts';
import { filterByCategory, type PrefsDb } from '../_shared/marketingConsent.ts';
import { insertSentEmail, type SentEmailClient } from '../_shared/sentEmailLog.ts';
import { handleAutomations, type ClaimedMail, type EventInfo, type Template } from './handler.ts';

serve((req) => {
  if (req.method === 'OPTIONS') return new Response('ok');
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  // Every read throws on error: better no mail than a wrong one.
  const rows = async <T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as T[];
  };

  return handleAutomations(req, {
    cronSecret: Deno.env.get('CRON_SECRET') ?? '',
    mailConfigured,
    siteConfig: getSiteConfig,
    claim: (limit) => rows<ClaimedMail>(db.rpc('claim_email_automations', { p_limit: limit })),
    finish: async (sent, failed, skipped) => {
      const { error } = await db.rpc('finish_email_automations', { p_sent: sent, p_failed: failed, p_skipped: skipped });
      if (error) throw new Error(error.message);
    },
    templates: (ids) => rows<Template>(db.from('email_templates').select('*').in('id', ids)),
    events: (ids) => ids.length ? // `*`: `translations` only exists after migration 20261223250000.
      rows<EventInfo>(db.from('events').select('*').in('id', ids)) : Promise.resolve([]),
    courseLanguages: async (ids) => {
      const list = ids.length ? await rows<{ id: string; language: string }>(db.from('courses').select('id, language').in('id', ids)) : [];
      return new Map(list.map((c) => [c.id, c.language]));
    },
    filterConsent: (category, mails) => filterByCategory(db as unknown as PrefsDb, category, mails, (m) => m.user_id),
    personalizeDb: db as unknown as PersonalizeDb,
    sendBatch,
    logSent: async (row) => {
      const { error } = await insertSentEmail(db as unknown as SentEmailClient, row, 'automation');
      if (error) console.warn('[email-automations] could not log in sent_emails:', error);
    },
  });
});
