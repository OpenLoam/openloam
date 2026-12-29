import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { BadgeCertificate, Site } from './credential.ts';

/** With service_role, since the public check has neither language nor course. Never more columns than the badge shows. */
export async function findCertificate(db: SupabaseClient, id: string): Promise<BadgeCertificate | null> {
  const { data, error } = await db.from('certificates')
    .select('id, participant_name, course_title, language, issued_on, course_id')
    .eq('id', id).is('revoked_at', null).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * The issuer's address and name, for something that is signed for good. Not getSiteConfig: that one is for
 * mail and goes on with its standard values when the settings cannot be read. Here a failed read is an
 * error, and what is not set anywhere is '' (the handler then does not sign).
 */
export async function findSite(db: SupabaseClient, env: (name: string) => string | undefined): Promise<Site> {
  const { data, error } = await db.from('admin_settings').select('key, value').in('key', ['site_url', 'site_name']);
  if (error) throw new Error(error.message);
  const value = (key: string, secret: string) =>
    (data as { key: string; value: string | null }[]).find((r) => r.key === key)?.value?.trim() || env(secret)?.trim() || '';
  return { siteUrl: value('site_url', 'SITE_URL').replace(/\/+$/, ''), siteName: value('site_name', 'SITE_NAME') };
}
