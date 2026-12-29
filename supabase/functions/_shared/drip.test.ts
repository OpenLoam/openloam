// Deno test: deno test --allow-env supabase/functions/_shared/
import { assertEquals } from 'jsr:@std/assert@1';
import { getModuleAvailability } from './drip.ts';

const now = new Date('2026-06-15T12:00:00Z');

Deno.test('without drip the module is unlocked', () => {
  assertEquals(getModuleAvailability({}, null, null, 'cohort_start', now), { available: true, availableAt: null });
});

Deno.test('fixed date: future locked, past unlocked', () => {
  assertEquals(getModuleAvailability({ available_from: '2026-06-16T00:00:00Z' }, null, null, 'cohort_start', now).available, false);
  assertEquals(getModuleAvailability({ available_from: '2026-06-01T00:00:00Z' }, null, null, 'cohort_start', now).available, true);
});

Deno.test('relative drip from the cohort start', () => {
  const m = { available_after_days: 7 };
  assertEquals(getModuleAvailability(m, '2026-01-01T00:00:00Z', '2026-06-10T00:00:00Z', 'cohort_start', now).available, false);
  assertEquals(getModuleAvailability(m, '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z', 'cohort_start', now).available, true);
});

Deno.test('relative drip from enrollment (enrolled_at)', () => {
  const m = { available_after_days: 7 };
  assertEquals(getModuleAvailability(m, '2026-06-10T00:00:00Z', '2026-01-01T00:00:00Z', 'enrolled_at', now).available, false);
  assertEquals(getModuleAvailability(m, '2026-06-01T00:00:00Z', '2026-06-10T00:00:00Z', 'enrolled_at', now).available, true);
});

Deno.test('cohort_start without a cohort falls back to the enrollment date', () => {
  assertEquals(getModuleAvailability({ available_after_days: 30 }, '2026-06-10T00:00:00Z', null, 'cohort_start', now).available, false);
});

Deno.test('both days and fixed date: the latest applies', () => {
  const m = { available_after_days: 1, available_from: '2026-06-20T00:00:00Z' };
  const r = getModuleAvailability(m, '2026-06-01T00:00:00Z', null, 'enrolled_at', now);
  assertEquals(r.available, false);
  assertEquals(r.availableAt?.toISOString(), '2026-06-20T00:00:00.000Z');
});

Deno.test('common start: nothing opens before the start date, even without drip', () => {
  const r = getModuleAvailability({}, '2026-06-01T00:00:00Z', '2026-07-01', 'cohort_start', now);
  assertEquals(r.available, false);
  assertEquals(r.availableAt?.toISOString(), '2026-07-01T00:00:00.000Z');
  assertEquals(getModuleAvailability({}, '2026-06-01T00:00:00Z', '2026-06-15', 'cohort_start', now).available, true);
});

Deno.test('common start: a fixed date before the start still waits for the start', () => {
  const r = getModuleAvailability({ available_from: '2026-06-01T00:00:00Z' }, null, '2026-07-01', 'cohort_start', now);
  assertEquals(r.availableAt?.toISOString(), '2026-07-01T00:00:00.000Z');
});

Deno.test('individual start and self-paced are not affected by the start date', () => {
  assertEquals(getModuleAvailability({}, '2026-06-01T00:00:00Z', '2026-07-01', 'enrolled_at', now), { available: true, availableAt: null });
});
