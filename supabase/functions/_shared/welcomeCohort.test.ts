// Deno test: deno test --allow-env supabase/functions/_shared/welcomeCohort.test.ts
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { welcomeTimingSentence } from './welcomeCohort.ts';

const NOW = new Date('2026-12-12T10:00:00Z');

Deno.test('no cohort: the course is open', () => {
  assertEquals(welcomeTimingSentence(null, 'sv', false, NOW), 'Kursen är öppen och du kan börja när du är redo.');
  assertEquals(welcomeTimingSentence(null, 'en', true, NOW), 'The course is open and you can start whenever you are ready.');
});

Deno.test('self-paced: own pace, no name or date', () => {
  const sv = welcomeTimingSentence({ name: 'Open enrollment', start_date: '2026-11-28', self_paced: true }, 'sv', true, NOW);
  assertEquals(sv, 'Du kan börja direkt och gå igenom kursen i din egen takt.');
  assert(!sv.includes('Open enrollment'));
  const en = welcomeTimingSentence({ name: '', start_date: null, self_paced: true }, 'en', false, NOW);
  assertEquals(en, 'You can start right away and go through the course at your own pace.');
});

Deno.test('upcoming cohort with drip: start date and stepwise, not "start right away"', () => {
  const sv = welcomeTimingSentence({ name: 'VT 2027', start_date: '2027-01-10', self_paced: false }, 'sv', true, NOW);
  assertStringIncludes(sv, 'Din omgång <strong>VT 2027</strong> startar');
  assertStringIncludes(sv, 'Kursen öppnas då, och sedan öppnas modulerna stegvis.');
  assert(!sv.includes('direkt'));
  const en = welcomeTimingSentence({ name: 'Spring', start_date: '2027-01-10' }, 'en', true, NOW);
  assertStringIncludes(en, 'Your cohort <strong>Spring</strong> starts on 10 January 2027.');
});

Deno.test('upcoming cohort, common start without drip: the course opens then', () => {
  const sv = welcomeTimingSentence({ name: 'VT', start_date: '2027-01-10' }, 'sv', false, NOW);
  assertStringIncludes(sv, 'startar 10 januari 2027. Kursen öppnas då.');
  assert(!sv.includes('redan nu'));
});

Deno.test('upcoming cohort, individual start: start right now', () => {
  const sv = welcomeTimingSentence({ name: 'VT', start_date: '2027-01-10', drip_base: 'enrolled_at' }, 'sv', false, NOW);
  assertStringIncludes(sv, 'Du kan börja kursen redan nu.');
  const en = welcomeTimingSentence({ name: 'VT', start_date: '2027-01-10', drip_base: 'enrolled_at' }, 'en', true, NOW);
  assertStringIncludes(en, 'from your enrolment');
});

Deno.test('started cohort (also on the start day): start right away', () => {
  const sv = welcomeTimingSentence({ name: 'HT', start_date: '2026-12-12' }, 'sv', true, NOW);
  assertStringIncludes(sv, 'startade');
  assertStringIncludes(sv, 'så du kan börja direkt.');
  const en = welcomeTimingSentence({ name: 'Autumn', start_date: '2026-09-01' }, 'en', false, NOW);
  assertStringIncludes(en, 'started on 1 September 2026, so you can start right away.');
});

Deno.test('cohort without a name gets no empty bold; the name is escaped', () => {
  const noName = welcomeTimingSentence({ name: '', start_date: '2027-01-10' }, 'sv', false, NOW);
  assert(!noName.includes('<strong>'));
  assertStringIncludes(noName, 'Din omgång startar');
  const evil = welcomeTimingSentence({ name: '<script>', start_date: '2027-01-10' }, 'sv', false, NOW);
  assertStringIncludes(evil, '&lt;script&gt;');
});
