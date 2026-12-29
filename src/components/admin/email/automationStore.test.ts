import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { placeholderToken, PLACEHOLDER_KEYS } from '@/lib/emailPlaceholders';
import { EXAMPLES, TRIGGERS, automationProblem, cleanAutomation, parseDailyLimit, splitOffset, toOffsetHours, type AutomationInput } from './automationStore';

const rule: AutomationInput = { name: 'A', trigger_type: 'enrolled', offset_hours: 72, course_id: 'c', event_id: 'e', template_id: 't' };

describe('automatic emails', () => {
  it('the wait is shown as whole days when possible', () => {
    expect(splitOffset(72)).toEqual({ value: 3, unit: 'days' });
    expect(splitOffset(30)).toEqual({ value: 30, unit: 'hours' });
    expect(splitOffset(0)).toEqual({ value: 0, unit: 'hours' });
    expect(toOffsetHours(3, 'days')).toBe(72);
  });
  it('finds the same problems as the database', () => {
    expect(automationProblem(rule)).toBeNull();
    expect(automationProblem({ ...rule, name: ' ' })).toBe('name');
    expect(automationProblem({ ...rule, template_id: '' })).toBe('template');
    for (const offset_hours of [-1, 8761, 1.5, NaN]) expect(automationProblem({ ...rule, offset_hours })).toBe('offset');
    expect(automationProblem({ ...rule, trigger_type: 'before_event', offset_hours: 0 })).toBe('beforeEvent');
  });
  it('stores only the target that belongs to the trigger', () => {
    expect(cleanAutomation(rule)).toMatchObject({ course_id: 'c', event_id: null });
    expect(cleanAutomation({ ...rule, trigger_type: 'before_event' })).toMatchObject({ course_id: null, event_id: 'e' });
  });
  it('a missing or broken limit gives the default', () => {
    expect(parseDailyLimit('{"v":1,"daily_limit":10}')).toBe(10);
    for (const raw of [null, '', '{x', '{"daily_limit":"9"}', '{"daily_limit":-1}']) expect(parseDailyLimit(raw)).toBe(50);
  });
  it('the examples use only known placeholders, in both languages', () => {
    const known = new Set(PLACEHOLDER_KEYS.map(placeholderToken));
    for (const x of TRIGGERS) {
      const e = EXAMPLES[x];
      const used = (s: string) => s.match(/\{\{[^}]*\}\}/g) ?? [];
      for (const token of [e.subject, e.html, e.subjectEn, e.htmlEn].flatMap(used)) expect(known.has(token), token).toBe(true);
      expect(used(e.html).sort()).toEqual(used(e.htmlEn).sort());
      if (x !== 'before_event') expect(e.html).not.toContain('event_');
    }
  });
});
