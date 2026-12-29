import { supabase } from '@/integrations/supabase/client';
import type { AppLanguage } from '@/lib/languages';
import { createEmailTemplate, fetchEmailTemplates } from './templateStore';

/**
 * Automatic emails: rules in `email_automations` (migration 20261223170000). The edge
 * function email-automations sends; admin only edits the rules. The tables are missing in the generated
 * types until they are regenerated, hence the local types and the untyped client.
 */
export const AUTOMATIONS_KEY = ['email-automations'] as const;
export const AUTOMATION_LIMIT_KEY = 'email_automations';

export const TRIGGERS = ['enrolled', 'course_completed', 'before_event'] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface AutomationInput {
  name: string;
  trigger_type: Trigger;
  offset_hours: number;
  /** null = all courses / all events. */
  course_id: string | null;
  event_id: string | null;
  template_id: string;
}
export interface Automation extends AutomationInput { id: string; enabled: boolean }

export interface AutomationStats {
  automation_id: string; sent: number; failed: number; waiting: number;
  last_sent_at: string | null; used_today: number; daily_limit: number;
}

export const DEFAULT_DAILY_LIMIT = 50;
export const MAX_OFFSET_HOURS = 8760;

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; code?: string } | null }>;
interface Table {
  select(c: string): { order(c: string, o: { ascending: boolean }): Result<Automation[]> };
  insert(row: Record<string, unknown>): Result<null>;
  update(row: Record<string, unknown>): { eq(c: string, v: string): Result<null> };
  delete(): { eq(c: string, v: string): Result<null> };
}
const client = supabase as unknown as { from(t: string): Table; rpc(fn: string): Result<AutomationStats[]> };
const table = () => client.from('email_automations');

async function run<T>(q: Result<T>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

export type DelayUnit = 'hours' | 'days';

/** Whole days are shown as days, everything else as hours. */
export function splitOffset(hours: number): { value: number; unit: DelayUnit } {
  return hours > 0 && hours % 24 === 0 ? { value: hours / 24, unit: 'days' } : { value: hours, unit: 'hours' };
}

export function toOffsetHours(value: number, unit: DelayUnit): number {
  return Math.round(value * (unit === 'days' ? 24 : 1));
}

/** The first problem as a translation key under `email.automations.errors`, or null. Mirrors the CHECKs in the database. */
export function automationProblem(a: AutomationInput): 'name' | 'template' | 'offset' | 'beforeEvent' | null {
  if (!a.name.trim() || a.name.trim().length > 120) return 'name';
  if (!a.template_id) return 'template';
  if (!Number.isInteger(a.offset_hours) || a.offset_hours < 0 || a.offset_hours > MAX_OFFSET_HOURS) return 'offset';
  if (a.trigger_type === 'before_event' && a.offset_hours < 1) return 'beforeEvent';
  return null;
}

/** Only the target that belongs to the trigger is stored. */
export function cleanAutomation(a: AutomationInput): AutomationInput {
  const event = a.trigger_type === 'before_event';
  return {
    name: a.name.trim(), trigger_type: a.trigger_type, offset_hours: a.offset_hours, template_id: a.template_id,
    course_id: event ? null : a.course_id, event_id: event ? a.event_id : null,
  };
}

export async function fetchAutomations(): Promise<{ rules: Automation[]; stats: Map<string, AutomationStats> }> {
  const [rules, stats] = await Promise.all([
    run(table().select('id, name, trigger_type, offset_hours, course_id, event_id, template_id, enabled').order('created_at', { ascending: true })),
    run(client.rpc('email_automation_stats')),
  ]);
  return { rules: rules ?? [], stats: new Map((stats ?? []).map((s) => [s.automation_id, s])) };
}

/** New rules are always switched off; the database also defaults to off. */
export async function saveAutomation(id: string | null, input: AutomationInput): Promise<void> {
  const row = { ...cleanAutomation(input) };
  await (id ? run(table().update(row).eq('id', id)) : run(table().insert({ ...row, enabled: false })));
}
export async function setAutomationEnabled(id: string, enabled: boolean): Promise<void> {
  await run(table().update({ enabled }).eq('id', id));
}
export async function deleteAutomation(id: string): Promise<void> {
  await run(table().delete().eq('id', id));
}

export function parseDailyLimit(raw: string | null | undefined): number {
  try {
    const n = (JSON.parse(raw ?? '') as { daily_limit?: unknown }).daily_limit;
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 10000 ? n : DEFAULT_DAILY_LIMIT;
  } catch { return DEFAULT_DAILY_LIMIT; }
}
export async function saveDailyLimit(limit: number): Promise<void> {
  const { error } = await supabase.from('admin_settings').upsert({
    key: AUTOMATION_LIMIT_KEY, value: JSON.stringify({ v: 1, daily_limit: limit }), updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

export interface Example { trigger: Trigger; offsetHours: number; name: string; subject: string; html: string; subjectEn: string; htmlEn: string }

/** Ready texts to start from. Practical mails about something the person has joined ⇒ course activities. */
export const EXAMPLES: Record<Trigger, Omit<Example, 'name'>> = {
  enrolled: {
    trigger: 'enrolled', offsetHours: 72,
    subject: 'Hur går det med {{course_title}}?',
    html: '<p>Hej {{first_name}},</p><p>Nu har du haft några dagar med {{course_title}}. Har du kommit igång? Är det något du undrar över är det bara att svara på det här mejlet.</p><p><a href="{{course_url}}">Fortsätt kursen</a></p><p>{{site_name}}</p>',
    subjectEn: 'How is {{course_title}} going?',
    htmlEn: '<p>Hi {{first_name}},</p><p>You have now had a few days with {{course_title}}. Have you got started? If there is anything you wonder about, just reply to this email.</p><p><a href="{{course_url}}">Continue the course</a></p><p>{{site_name}}</p>',
  },
  course_completed: {
    trigger: 'course_completed', offsetHours: 0,
    subject: 'Bra jobbat, du har gått klart {{course_title}}!',
    html: '<p>Hej {{first_name}},</p><p>Du har gått igenom alla lektioner i {{course_title}}. Bra jobbat! Vad tar du med dig? Berätta gärna i ett omdöme på kursens sida.</p><p><a href="{{course_page_url}}">Till kursens sida</a></p><p>{{site_name}}</p>',
    subjectEn: 'Well done, you have completed {{course_title}}!',
    htmlEn: '<p>Hi {{first_name}},</p><p>You have gone through every lesson in {{course_title}}. Well done! What will you take with you? Feel free to leave a review on the course page.</p><p><a href="{{course_page_url}}">To the course page</a></p><p>{{site_name}}</p>',
  },
  before_event: {
    trigger: 'before_event', offsetHours: 72,
    subject: 'Snart ses vi: {{event_title}}',
    html: '<p>Hej {{first_name}},</p><p>Snart är det dags för {{event_title}}: {{event_start}}. Fundera gärna redan nu på vad du vill få ut av träffen.</p><p><a href="{{event_url}}">Länk till träffen</a></p><p>{{site_name}}</p>',
    subjectEn: 'See you soon: {{event_title}}',
    htmlEn: '<p>Hi {{first_name}},</p><p>It is soon time for {{event_title}}: {{event_start}}. Think about what you would like to get out of it.</p><p><a href="{{event_url}}">Link to the event</a></p><p>{{site_name}}</p>',
  },
};

/** Creates the example's template and a rule that uses it, switched off. */
export async function createExample(trigger: Trigger, name: string, base: AppLanguage): Promise<void> {
  const ex = EXAMPLES[trigger];
  const before = new Set((await fetchEmailTemplates()).map((t) => t.id));
  // The base text is Swedish only on a site that offers Swedish.
  await createEmailTemplate(name, {
    ...(base === 'sv' ? { subject: ex.subject, html: ex.html, subject_en: ex.subjectEn, html_en: ex.htmlEn } : { subject: ex.subjectEn, html: ex.htmlEn, subject_en: '', html_en: '' }),
    email_type: 'kursaktiviteter',
  });
  const created = (await fetchEmailTemplates()).find((t) => !before.has(t.id) && t.name === name);
  if (!created) throw new Error('template');
  await saveAutomation(null, { name, trigger_type: trigger, offset_hours: ex.offsetHours, course_id: null, event_id: null, template_id: created.id });
}
