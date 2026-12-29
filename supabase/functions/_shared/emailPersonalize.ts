import { emailLang, type EmailLang } from './emailI18n.ts';
import { localized } from './contentTranslations.ts';
import { siteUrlFor } from './sitePaths.ts';
import { formatEventDate, formatEventTime } from './emailTemplates.ts';
import { ACTIVE_ENROLLMENT_STATUSES } from './enrollmentStatus.ts';
import {
  applyPlaceholders, cohortLabel, cohortStartLabel, firstNameOf, placeholdersIn,
  type PlaceholderKey, type PlaceholderValues,
} from './emailPlaceholders.ts';

/**
 * Per-recipient personalisation of manual emails: the optional English version and the
 * placeholders. The send-email function calls `buildPersonalizer` once per send and `personalize` once per
 * recipient. Without placeholders and without an English version it returns the original subject and html
 * untouched (and makes no database queries), so mails that do not use the feature behave as before.
 */

/** The slice of the supabase-js query builder that is used here (so tests can fake it). */
export interface PersonalizeDb {
  from(table: string): PersonalizeQuery;
}

/** A chainable, awaitable query (loosely typed on purpose: rows are cast where they are read). */
export interface PersonalizeQuery extends PromiseLike<{ data: unknown[] | null }> {
  select(columns: string): PersonalizeQuery;
  in(column: string, values: unknown[]): PersonalizeQuery;
  eq(column: string, value: unknown): PersonalizeQuery;
  order(column: string, opts: { ascending: boolean }): PersonalizeQuery;
  limit(count: number): PersonalizeQuery;
  maybeSingle(): PromiseLike<{ data: Record<string, unknown> | null }>;
}

export interface PersonalizeRecipient {
  id: string;
  /** True for campaign_leads (their id is not a profile id). */
  isLead: boolean;
}

export interface PersonalizeInput {
  subject: string;
  html: string;
  subjectEn?: string;
  htmlEn?: string;
  /** Versions in further languages, by language code. One without html is not used. */
  versions?: Record<string, { subject?: string; html?: string }>;
  recipients: PersonalizeRecipient[];
  /** Set for course sends: enables course_title, course_url, course_page_url and the cohort placeholders. */
  courseId?: string | null;
  /** Set for automatic emails before an event: enables event_title, event_start and event_url. */
  event?: { title: string; titleEn: string | null; translations?: unknown; startsAt: string; url: string } | null;
  /** Language of the course (footer language) – the default language for recipients without a profile. */
  defaultLang: EmailLang;
  siteName: string;
  siteUrl: string;
  discordInviteUrl: string;
}

/** `translations` from the database or a call: only texts, and only versions with a message. */
export function mailVersions(value: unknown): Record<string, { subject: string; html: string }> {
  const out: Record<string, { subject: string; html: string }> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [lang, v] of Object.entries(value)) {
    const { subject, html } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    if (/^[a-z]{2}$/.test(lang) && lang !== 'sv' && lang !== 'en' && typeof html === 'string' && html.trim()) {
      out[lang] = { subject: typeof subject === 'string' ? subject.trim() : '', html };
    }
  }
  return out;
}

/** `lang`: the language of the text, for the footer. */
export interface Personalized { subject: string; html: string; lang: EmailLang }
export type Personalizer = (recipientId: string) => Personalized;

interface ProfileRow { id: string; name: string | null; preferred_language: string | null }
interface LeadRow { id: string; name: string | null }
interface CohortRow { id: string; name: string | null; start_date: string | null; self_paced: boolean | null }

const CHUNK = 200;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

export async function buildPersonalizer(db: PersonalizeDb, input: PersonalizeInput): Promise<Personalizer> {
  const subjectEn = (input.subjectEn ?? '').trim();
  const htmlEn = (input.htmlEn ?? '').trim();
  const hasEnglish = htmlEn !== '';
  const versions = Object.entries(input.versions ?? {}).filter(([, v]) => v.html?.trim());
  const version = new Map(versions);
  const used = new Set<PlaceholderKey>(
    placeholdersIn([input.subject, input.html, hasEnglish ? subjectEn : '', hasEnglish ? htmlEn : '', ...versions.flatMap(([, v]) => [v.subject ?? '', v.html ?? ''])].join('\n')),
  );
  if (used.size === 0 && !hasEnglish && versions.length === 0) {
    return () => ({ subject: input.subject, html: input.html, lang: input.defaultLang });
  }

  const accountIds = input.recipients.filter((r) => !r.isLead).map((r) => r.id);
  const leadIds = input.recipients.filter((r) => r.isLead).map((r) => r.id);

  // Profiles: name and language (decides which version the recipient gets).
  const profiles = new Map<string, ProfileRow>();
  for (const part of chunks(accountIds)) {
    const { data } = await db.from('profiles').select('id, name, preferred_language').in('id', part);
    for (const p of (data ?? []) as ProfileRow[]) profiles.set(p.id, p);
  }
  const leads = new Map<string, LeadRow>();
  if (used.has('name') || used.has('first_name')) {
    for (const part of chunks(leadIds)) {
      const { data } = await db.from('campaign_leads').select('id, name').in('id', part);
      for (const l of (data ?? []) as LeadRow[]) leads.set(l.id, l);
    }
  }

  // Course (course sends only)
  let courseTitle = '';
  let courseSlug = '';
  if (input.courseId && (used.has('course_title') || used.has('course_url') || used.has('course_page_url'))) {
    const { data } = await db.from('courses').select('title, slug').eq('id', input.courseId).maybeSingle();
    if (data) {
      courseTitle = String(data.title ?? '');
      courseSlug = String(data.slug ?? '');
    }
  }

  // Cohort per participant (course sends only; a self-paced cohort has no start date)
  const cohortByUser = new Map<string, CohortRow>();
  if (input.courseId && (used.has('cohort_name') || used.has('cohort_start'))) {
    const { data: enrollments } = await db
      .from('enrollments')
      .select('user_id, cohort_id')
      .eq('course_id', input.courseId)
      .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]);
    const cohortIds = [...new Set(((enrollments ?? []) as { cohort_id: string | null }[])
      .map((e) => e.cohort_id).filter((id): id is string => !!id))];
    const cohorts = new Map<string, CohortRow>();
    for (const part of chunks(cohortIds)) {
      const { data } = await db.from('cohorts').select('id, name, start_date, self_paced').in('id', part);
      for (const c of (data ?? []) as CohortRow[]) cohorts.set(c.id, c);
    }
    for (const e of (enrollments ?? []) as { user_id: string; cohort_id: string | null }[]) {
      const c = e.cohort_id ? cohorts.get(e.cohort_id) : undefined;
      if (c) cohortByUser.set(e.user_id, c);
    }
  }

  // Blog: the latest published post (a manual send has no post of its own to point at).
  let blogTitle = '';
  if (used.has('blog_title')) {
    const { data } = await db
      .from('blog_posts')
      .select('title')
      .eq('is_published', true)
      .order('published_at', { ascending: false })
      .limit(1);
    blogTitle = String(((data ?? []) as { title?: string }[])[0]?.title ?? '');
  }

  const leadSet = new Set(leadIds);
  return (recipientId: string): Personalized => {
    const profile = profiles.get(recipientId);
    const lang = !leadSet.has(recipientId) && profile?.preferred_language
      ? emailLang(profile.preferred_language)
      : input.defaultLang;
    const english = hasEnglish && lang !== 'sv';
    // The recipient's own version, otherwise English, otherwise the base text.
    const own = version.get(lang);
    const subjectSrc = own?.subject?.trim() || (english ? (subjectEn || input.subject) : input.subject);
    const htmlSrc = own?.html ?? (english ? htmlEn : input.html);
    const textLang = own ? lang : english ? 'en' : input.defaultLang;
    if (used.size === 0) return { subject: subjectSrc, html: htmlSrc, lang: textLang };

    const name = (leadSet.has(recipientId) ? leads.get(recipientId)?.name : profile?.name) ?? '';
    const cohort = cohortByUser.get(recipientId);
    const values: PlaceholderValues = {
      name: name.trim(),
      first_name: firstNameOf(name),
      course_title: courseTitle,
      // The participant's course page (as in the welcome email) and the public page, in the recipient's language.
      course_url: courseSlug ? siteUrlFor(input.siteUrl, 'appCourse', lang, courseSlug) : '',
      course_page_url: courseSlug ? siteUrlFor(input.siteUrl, 'courses', lang, courseSlug) : '',
      cohort_name: cohortLabel(cohort, lang),
      cohort_start: cohortStartLabel(cohort, lang),
      site_name: input.siteName,
      blog_title: blogTitle,
      discord_url: input.discordInviteUrl,
      event_title: input.event
        ? localized({ title: input.event.title, title_en: input.event.titleEn, translations: input.event.translations }, 'title', lang)
        : '',
      event_start: input.event ? `${formatEventDate(input.event.startsAt, lang)} ${formatEventTime(input.event.startsAt, lang)}` : '',
      event_url: input.event?.url ?? '',
    };
    return {
      subject: applyPlaceholders(subjectSrc, values, 'text'),
      html: applyPlaceholders(htmlSrc, values, 'html'),
      lang: textLang,
    };
  };
}
