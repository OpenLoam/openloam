import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { buildPersonalizer, type PersonalizeDb, type PersonalizeInput, mailVersions, type Personalized } from './emailPersonalize.ts';

/** A thenable query builder that records calls and answers from a table map. */
function fakeDb(tables: Record<string, unknown[]>, calls: string[] = []): PersonalizeDb {
  return {
    from(table: string) {
      calls.push(table);
      const rows = tables[table] ?? [];
      const builder = {
        select: () => builder, in: () => builder, eq: () => builder, order: () => builder,
        limit: () => builder,
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null }),
        then: (resolve: (v: { data: unknown[] }) => unknown) => resolve({ data: rows }),
      };
      return builder as unknown as ReturnType<PersonalizeDb['from']>;
    },
  };
}

const base: PersonalizeInput = {
  subject: 'Hej {{first_name}}',
  html: '<p>{{name}} i {{course_title}}</p>',
  recipients: [{ id: 'u1', isLead: false }, { id: 'u2', isLead: false }, { id: 'l1', isLead: true }],
  courseId: 'c1',
  defaultLang: 'sv',
  siteName: 'Min Sajt',
  siteUrl: 'https://example.org/',
  discordInviteUrl: '',
};

/** Without the language, which has a test of its own. */
const text = ({ subject, html }: Personalized) => ({ subject, html });

Deno.test('without placeholders and English version nothing is queried or changed', async () => {
  const calls: string[] = [];
  const p = await buildPersonalizer(fakeDb({}, calls), { ...base, subject: 'S', html: '<p>H</p>' });
  assertEquals(text(p('u1')), { subject: 'S', html: '<p>H</p>' });
  assertEquals(calls, []);
});

Deno.test('personalises name, first name, course and escapes html', async () => {
  const db = fakeDb({
    profiles: [{ id: 'u1', name: 'Anna <Berg>', preferred_language: 'sv' }, { id: 'u2', name: null, preferred_language: 'sv' }],
    campaign_leads: [{ id: 'l1', name: 'Lars Lead' }],
    courses: [{ title: 'Kurs & Co', slug: 'kurs-co' }],
  });
  const p = await buildPersonalizer(db, base);
  assertEquals(text(p('u1')), { subject: 'Hej Anna', html: '<p>Anna &lt;Berg&gt; i Kurs &amp; Co</p>' });
  assertEquals(text(p('u2')), { subject: 'Hej ', html: '<p> i Kurs &amp; Co</p>' });
  assertEquals(p('l1').subject, 'Hej Lars');
});

Deno.test('course placeholders are empty when the send has no course', async () => {
  const db = fakeDb({ profiles: [{ id: 'u1', name: 'Anna', preferred_language: 'sv' }] });
  const p = await buildPersonalizer(db, { ...base, courseId: null, html: '[{{course_title}}][{{course_url}}][{{course_page_url}}][{{cohort_name}}][{{cohort_start}}]' });
  assertEquals(p('u1').html, '[][][][][]');
});

Deno.test('course_url, cohort name and start per participant; self-paced has no start date', async () => {
  const db = fakeDb({
    profiles: [{ id: 'u1', name: 'A', preferred_language: 'sv' }, { id: 'u2', name: 'B', preferred_language: 'en' }],
    courses: [{ title: 'K', slug: 'k' }],
    enrollments: [{ user_id: 'u1', cohort_id: 'h1' }, { user_id: 'u2', cohort_id: 'h2' }],
    cohorts: [
      { id: 'h1', name: 'Vår', start_date: '2027-03-01', self_paced: false },
      { id: 'h2', name: '', start_date: null, self_paced: true },
    ],
  });
  const p = await buildPersonalizer(db, {
    ...base,
    recipients: [{ id: 'u1', isLead: false }, { id: 'u2', isLead: false }],
    html: '{{course_url}}|{{course_page_url}}|{{cohort_name}}|{{cohort_start}}',
  });
  assertEquals(p('u1').html, 'https://example.org/app/kurs/k|https://example.org/sv/courses/k|Vår|1 mars 2027');
  assertEquals(p('u2').html, 'https://example.org/app/course/k|https://example.org/en/courses/k|Self-paced|');
});

Deno.test('blog_title is the latest published post, site_name and discord_url come from the config', async () => {
  const db = fakeDb({ blog_posts: [{ title: 'Senaste' }], profiles: [] });
  const p = await buildPersonalizer(db, {
    ...base, subject: '{{blog_title}}', html: '{{site_name}} {{discord_url}}', discordInviteUrl: 'https://discord.gg/x',
  });
  assertEquals(text(p('u1')), { subject: 'Senaste', html: 'Min Sajt https://discord.gg/x' });
});

Deno.test('the English version goes to profiles with language en, others get Swedish; leads follow the default', async () => {
  const db = fakeDb({
    profiles: [{ id: 'u1', name: 'A', preferred_language: 'en' }, { id: 'u2', name: 'B', preferred_language: 'sv' }],
  });
  const input = {
    ...base, subject: 'Hej', html: '<p>Hej {{first_name}}</p>', subjectEn: 'Hello', htmlEn: '<p>Hello {{first_name}}</p>', courseId: null,
  };
  const p = await buildPersonalizer(db, input);
  assertEquals(text(p('u1')), { subject: 'Hello', html: '<p>Hello A</p>' });
  assertEquals(text(p('u2')), { subject: 'Hej', html: '<p>Hej B</p>' });
  assertEquals(text(p('l1')), { subject: 'Hej', html: '<p>Hej </p>' });
  const pEn = await buildPersonalizer(db, { ...input, defaultLang: 'en' });
  assertEquals(pEn('l1').subject, 'Hello');
});

Deno.test('an English version without its own subject falls back to the Swedish subject', async () => {
  const db = fakeDb({ profiles: [{ id: 'u1', name: 'A', preferred_language: 'en' }] });
  const p = await buildPersonalizer(db, { ...base, subject: 'Ämne', html: 'sv', htmlEn: 'en', courseId: null });
  assertEquals(text(p('u1')), { subject: 'Ämne', html: 'en' });
});

Deno.test('versions in further languages: own version, otherwise English, otherwise the base text', async () => {
  const db = fakeDb({ profiles: [
    { id: 'u1', name: 'A', preferred_language: 'sv' }, { id: 'u2', name: 'B', preferred_language: 'en' },
  ] });
  const input = { ...base, subject: 'S', html: 'sv', courseId: null, versions: { en: { subject: 'E', html: 'own' }, sv: { html: ' ' } } };
  const p = await buildPersonalizer(db, input);
  assertEquals(text(p('u1')), { subject: 'S', html: 'sv' }); // a version without html is not used
  assertEquals(text(p('u2')), { subject: 'E', html: 'own' });
  const noSubject = await buildPersonalizer(db, { ...input, versions: { en: { html: 'own' } }, subjectEn: 'English', htmlEn: 'english' });
  assertEquals(text(noSubject('u2')), { subject: 'English', html: 'own' });
});

Deno.test('event title in the recipient\'s language', async () => {
  const db = fakeDb({ profiles: [{ id: 'u1', name: 'A', preferred_language: 'sv' }, { id: 'u2', name: 'B', preferred_language: 'en' }] });
  const p = await buildPersonalizer(db, {
    ...base, subject: '{{event_title}}', html: 'x', courseId: null,
    event: { title: 'Träff', titleEn: 'Event', translations: { de: { title: 'Treffen' } }, startsAt: '2027-01-01T10:00:00Z', url: '' },
  });
  assertEquals([p('u1').subject, p('u2').subject], ['Träff', 'Event']);
});

Deno.test('the language of the text goes along, for the footer', async () => {
  const db = fakeDb({ profiles: ['sv', 'en', 'es', 'de'].map((preferred_language, i) => ({ id: `u${i + 1}`, name: 'A', preferred_language })) });
  const recipients = [1, 2, 3, 4].map((n) => ({ id: `u${n}`, isLead: false }));
  const input = { ...base, recipients, subject: 'S', html: 'sv', subjectEn: 'E', htmlEn: 'en', courseId: null, defaultLang: 'sv', versions: mailVersions({ es: { subject: ' Hola ', html: 'es' } }) };
  const p = await buildPersonalizer(db, input);
  assertEquals(recipients.map((r) => p(r.id)), [
    { subject: 'S', html: 'sv', lang: 'sv' }, { subject: 'E', html: 'en', lang: 'en' }, { subject: 'Hola', html: 'es', lang: 'es' }, { subject: 'E', html: 'en', lang: 'en' },
  ]);
});

Deno.test('versions from outside: only texts with a message, never Swedish or English', () => {
  assertEquals(mailVersions({ es: { html: '<p>x</p>', subject: 3 }, de: { html: ' ', subject: 'x' }, sv: { html: 'x' }, en: { html: 'x' }, long: { html: 'x' }, fr: null }), { es: { subject: '', html: '<p>x</p>' } });
  for (const v of [null, undefined, 'x', ['x'], 3]) assertEquals(mailVersions(v), {});
});
