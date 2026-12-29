import { supabase } from '@/integrations/supabase/client';
import { cleanTranslations, type Translations } from '@/lib/contentTranslations';
import { cleanLessonHtml } from '@/lib/courseExport/sanitize';
import { isMissingColumnError } from '@/lib/emailHistory';

/** Query key for the template list (invalidate after every mutation). */
export const EMAIL_TEMPLATES_KEY = ['email-templates'] as const;

/**
 * Row in `email_templates` (migration 20261223090000). The generated types in
 * src/integrations/supabase/types.ts do not include the table yet, so this local type and the
 * untyped client below are used until they are regenerated.
 */
export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  subject_en: string;
  html: string;
  html_en: string;
  /** Further languages, `{ es: { subject, html } }`. Missing before migration 20261229150000. */
  translations?: Translations;
  email_type: string;
  created_at: string;
  updated_at: string;
}

/** What the mail form holds (and what a template stores). */
export interface EmailTemplateContent {
  subject: string;
  subject_en: string;
  html: string;
  html_en: string;
  translations?: Translations;
  email_type: string;
}

export const MAX_TEMPLATE_NAME_LENGTH = 120;

type DbError = { message: string; code?: string };
interface Result<T> { data: T | null; error: DbError | null }
interface UntypedTable {
  select(columns: string): { order(column: string, opts: { ascending: boolean }): PromiseLike<Result<EmailTemplate[]>> };
  insert(row: Record<string, unknown>): PromiseLike<{ error: DbError | null }>;
  update(row: Record<string, unknown>): { eq(column: string, value: string): PromiseLike<{ error: DbError | null }> };
  delete(): { eq(column: string, value: string): PromiseLike<{ error: DbError | null }> };
}

function table(): UntypedTable {
  return (supabase as unknown as { from(name: string): UntypedTable }).from('email_templates');
}

/** Only versions that have a text, with the message sanitised. */
export function cleanMailTranslations(value: unknown): Translations {
  return cleanTranslations(Object.fromEntries(Object.entries(cleanTranslations(value))
    .map(([lang, v]) => [lang, { subject: v.subject ?? '', html: cleanLessonHtml(v.html ?? '') ?? '' }])));
}

/**
 * Saves a row with `translations`, and once more without it if the database lacks the column and there is nothing
 * in it to lose. Otherwise the error is shown.
 */
export async function withoutMissingTranslations<R extends { error: DbError | null }>(
  row: Record<string, unknown>, run: (row: Record<string, unknown>) => PromiseLike<R>,
): Promise<R> {
  const result = await run(row);
  const { translations, ...rest } = row;
  const empty = !translations || Object.keys(translations).length === 0;
  return 'translations' in row && empty && isMissingColumnError(result.error) ? run(rest) : result;
}

/** Message HTML is sanitised when a template is saved (same DOMPurify basis as lesson HTML). */
export function cleanTemplateContent(content: EmailTemplateContent): EmailTemplateContent {
  return {
    ...content,
    subject: content.subject.trim(),
    subject_en: content.subject_en.trim(),
    html: cleanLessonHtml(content.html) ?? '',
    html_en: cleanLessonHtml(content.html_en) ?? '',
    translations: cleanMailTranslations(content.translations),
  };
}

export function normalizeTemplateName(name: string): string {
  return name.trim().slice(0, MAX_TEMPLATE_NAME_LENGTH);
}

/** Name for a duplicate: "<name> (copy)" kept within the length limit. */
export function duplicateName(name: string, suffix: string): string {
  return normalizeTemplateName(`${name.slice(0, MAX_TEMPLATE_NAME_LENGTH - suffix.length - 1)} ${suffix}`);
}

export async function fetchEmailTemplates(): Promise<EmailTemplate[]> {
  const { data, error } = await table().select('*').order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function createEmailTemplate(name: string, content: EmailTemplateContent): Promise<void> {
  const { error } = await withoutMissingTranslations({ name: normalizeTemplateName(name), ...cleanTemplateContent(content) }, (row) => table().insert(row));
  if (error) throw new Error(error.message);
}

export async function updateEmailTemplate(id: string, patch: Partial<EmailTemplateContent> & { name?: string }): Promise<void> {
  const row: Record<string, unknown> = { ...patch };
  if (patch.name !== undefined) row.name = normalizeTemplateName(patch.name);
  if (patch.html !== undefined) row.html = cleanLessonHtml(patch.html) ?? '';
  if (patch.html_en !== undefined) row.html_en = cleanLessonHtml(patch.html_en) ?? '';
  if (patch.translations !== undefined) row.translations = cleanMailTranslations(patch.translations);
  const { error } = await withoutMissingTranslations(row, (r) => table().update(r).eq('id', id));
  if (error) throw new Error(error.message);
}

export async function deleteEmailTemplate(id: string): Promise<void> {
  const { error } = await table().delete().eq('id', id);
  if (error) throw new Error(error.message);
}
