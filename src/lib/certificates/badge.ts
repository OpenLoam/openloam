import { supabase } from '@/integrations/supabase/client';
import { slugForFile } from '@/lib/csv';
import { certificateUrl, type Certificate } from './store';

/**
 * Certificates as Open Badges 3.0, made on request by the edge function `open-badges`. Only the server
 * knows whether there is a signing key, so it says whether badges are switched on.
 */
export type BadgeCertificate = Pick<Certificate, 'id' | 'course_title' | 'issued_on'>;

export async function badgesAvailable(): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke<{ available?: boolean }>('open-badges/status', { method: 'GET' });
  return !error && data?.available === true;
}

/** The address written into the badge. It answers for as long as the certificate is valid. */
export const badgeUrl = (siteUrl: string, id: string) => `${siteUrl.replace(/\/+$/, '')}/badges/${id.toLowerCase()}`;

/** Straight from the edge function, so that it also works where /badges is not passed on (local development). */
export async function downloadBadge(cert: BadgeCertificate): Promise<void> {
  const { data, error } = await supabase.functions.invoke<string>(`open-badges/${cert.id}`, { method: 'GET' });
  if (error || typeof data !== 'string') throw error ?? new Error('No badge in the answer');
  const href = URL.createObjectURL(new Blob([data], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = href;
  // The extension for signed badges in the specification, section 5.1.
  a.download = `${slugForFile(cert.course_title) || 'badge'}.jwt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/**
 * LinkedIn's form for adding a certification, filled in (https://addtoprofile.linkedin.com). A plain link:
 * LinkedIn gets the course, the issuer, the month and the address of the certificate, and only on a click.
 */
export function linkedInUrl(cert: BadgeCertificate, site: { siteUrl: string; siteName: string }, language: string): string {
  const [year, month] = cert.issued_on.split('-').map(Number);
  return `https://www.linkedin.com/profile/add?${new URLSearchParams({
    startTask: 'CERTIFICATION_NAME',
    name: cert.course_title,
    organizationName: site.siteName,
    issueYear: String(year),
    issueMonth: String(month),
    certUrl: certificateUrl(site.siteUrl, cert.id, language),
  })}`;
}
