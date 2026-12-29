import { supabase } from '@/integrations/supabase/client';
import { languageLocale } from '@/lib/languages';
import { route } from '@/lib/routes';

/**
 * Course certificates (`certificates`, migration 20261223240000). Only the database issues and revokes them.
 * Not in the generated types until they are regenerated, hence the local types and the untyped client.
 */
export type CertificateMode = 'off' | 'lessons' | 'manual';
export const CERTIFICATE_MODES: readonly CertificateMode[] = ['off', 'lessons', 'manual'];

export interface Certificate {
  id: string;
  user_id: string;
  course_id: string | null;
  participant_name: string;
  course_title: string;
  language: string;
  /** Calendar day, YYYY-MM-DD. */
  issued_on: string;
  revoked_at: string | null;
}

/** Why there is no certificate, or 'ok'. Same words as _issue_certificate in the database. */
export type CertificateStatus = 'ok' | 'off' | 'not_active' | 'not_completed' | 'not_marked' | 'name_missing' | 'revoked';

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Untyped {
  from(table: 'certificates'): { select(c: string): { eq(c: string, v: string): Result<Certificate[]> } };
  from(table: 'courses'): { select(c: string): { eq(c: string, v: string): { maybeSingle(): Result<{ certificate_mode?: string }> } } };
  rpc(fn: string, args: Record<string, unknown>): Result<unknown>;
}
const db = supabase as unknown as Untyped;

async function run<T>(q: Result<T>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

const COLUMNS = 'id, user_id, course_id, participant_name, course_title, language, issued_on, revoked_at';

/** The signed-in person's valid certificates, latest first. Also for courses they no longer have access to. */
export async function fetchMyCertificates(userId: string): Promise<Certificate[]> {
  const rows = (await run(db.from('certificates').select(COLUMNS).eq('user_id', userId))) ?? [];
  return rows.filter((c) => !c.revoked_at).sort((a, b) => b.issued_on.localeCompare(a.issued_on));
}

/** Issues the certificate if the course's rule is met, and says why if not. */
export async function claimMyCertificate(courseId: string): Promise<{ status: CertificateStatus; id: string | null }> {
  return (await run(db.rpc('claim_my_certificate', { p_course: courseId }))) as { status: CertificateStatus; id: string | null };
}

/** For the course's staff: the rule, and everyone's certificate (also revoked) by participant. */
export async function fetchCourseCertificates(courseId: string): Promise<{ mode: CertificateMode; byUser: Map<string, Certificate> }> {
  const [course, rows] = await Promise.all([
    run(db.from('courses').select('certificate_mode').eq('id', courseId).maybeSingle()),
    run(db.from('certificates').select(COLUMNS).eq('course_id', courseId)),
  ]);
  return { mode: parseCertificateMode(course?.certificate_mode), byUser: new Map((rows ?? []).map((c) => [c.user_id, c])) };
}

export async function setCertificate(courseId: string, userId: string, issued: boolean): Promise<CertificateStatus> {
  return (await run(db.rpc('set_certificate', { p_course: courseId, p_user: userId, p_issued: issued }))) as CertificateStatus;
}

export type VerifiedCertificate = Pick<Certificate, 'participant_name' | 'course_title' | 'issued_on'>;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The public check. null = no valid certificate has this id. */
export async function verifyCertificate(id: string): Promise<VerifiedCertificate | null> {
  if (!UUID.test(id)) return null;
  const rows = (await run(db.rpc('verify_certificate', { p_id: id }))) as VerifiedCertificate[] | null;
  return rows?.[0] ?? null;
}

export function parseCertificateMode(value: unknown): CertificateMode {
  return CERTIFICATE_MODES.find((m) => m === value) ?? 'off';
}

/** The day as written on the certificate, the same in every time zone. */
export function formatIssuedOn(day: string, language: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'long', timeZone: 'UTC' }).format(d);
}

export function certificateUrl(siteUrl: string, id: string, language: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${route('certificate', language, id)}`;
}
