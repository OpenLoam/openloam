import { describe, expect, it } from 'vitest';
import { exportToRows, findUnknownLessonTypes, rowsToExport, withoutUnknownLessonTypes } from './mapping';
import { COURSE_COLUMNS, LESSON_COLUMNS, MODULE_COLUMNS, type CourseRow, type LessonRow, type ModuleRow } from './rows';
import { COURSE_SCHEMAS, CURRENT_VERSION, findUnknownKeys } from './schema';

const course: CourseRow = {
  id: 'c-id',
  title: 'Hållbar vardag',
  slug: 'hallbar-vardag',
  description: '<p>Beskrivning</p>',
  cover_image_url: 'https://x.supabase.co/storage/v1/object/public/media/omslag.jpg',
  is_free: false,
  price_cents: 179000,
  price_company_cents: 143200,
  currency: 'EUR',
  is_published: true,
  created_at: '2026-01-01T00:00:00Z',
  created_by: null,
  updated_at: '2026-01-02T00:00:00Z',
  language: 'en',
  trailer_url: 'https://iframe.mediadelivery.net/embed/1/2',
  trailer_captions: { lang: 'en', vtt: 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n' },
  course_goal_enabled: true,
  certificate_mode: 'lessons',
  coaching_price_cents: 5000,
  coaching_cal_url: 'https://cal.com/anna/coaching',
  discord_category_id: 'DISC-1',
  discord_structure_created_at: '2026-01-03T00:00:00Z',
  listed: false,
  source_course_id: 'c-source',
};

const modules: ModuleRow[] = [
  {
    id: 'm2', course_id: 'c-id', title: 'Modul två', position: 1, created_at: 'x',
    available_after_days: 14, available_from: '2026-12-01T00:00:00.000Z', send_reminder_email: true,
    goals_enabled: true, discord_forum_channel_id: 'F', discord_role_id: 'R', discord_role_name: 'N',
  },
  {
    id: 'm1', course_id: 'c-id', title: 'Modul ett', position: 0, created_at: 'x',
    available_after_days: null, available_from: null, send_reminder_email: false,
    goals_enabled: false, discord_forum_channel_id: null, discord_role_id: null, discord_role_name: null,
  },
];

const lesson = (over: Partial<LessonRow>): LessonRow => ({
  id: 'l', module_id: 'm1', title: 'L', content_html: null, video_url: null, position: 0,
  is_free_preview: false, created_at: 'x', content: null, content_type: 'text', slug: 's',
  coaching_booking_url: null, webinar_starts_at: null, webinar_live_url: null, webinar_recorded_url: null,
  reflection_enabled: false, reflection_question: null, attachments: null, discord_thread_id: null,
  discord_thread_enabled: false, ...over,
});

const quiz = { questions: [{ id: 'q1', question: 'Fråga?', options: ['a', 'b'], correctIndex: 1, explanation: 'För att' },
  { id: 'q2', question: 'Två?', options: ['a', 'b', 'c', 'd'], correctIndex: 2, explanation: '', shuffle: true, showCount: 3 },
] };

const lessons: LessonRow[] = [
  lesson({
    id: 'a', module_id: 'm1', position: 0, title: 'Video', slug: 'video', content_type: 'video',
    video_url: 'https://iframe.mediadelivery.net/embed/9/9', content: 'Anteckning', content_html: '<p>Hej</p>',
    is_free_preview: true, reflection_enabled: true, reflection_question: 'Vad tar du med dig?',
    attachments: [{ name: 'Blad.pdf', url: 'https://x/blad.pdf', size: 10, mime: 'application/pdf' }],
    discord_thread_enabled: true, discord_thread_id: 'T',
  }),
  lesson({ id: 'b', module_id: 'm1', position: 1, title: 'Quiz', slug: 'quiz', content_type: 'quiz', content: JSON.stringify(quiz) }),
  lesson({
    id: 'c', module_id: 'm2', position: 0, title: 'Live', slug: 'live', content_type: 'webinar',
    webinar_starts_at: '2026-12-01T17:00:00Z', webinar_live_url: 'https://zoom.us/j/1', webinar_recorded_url: 'https://youtu.be/abc',
  }),
  lesson({ id: 'd', module_id: 'm2', position: 1, title: 'Boka', slug: 'boka', content_type: 'coaching', coaching_booking_url: 'https://cal.com/x' }),
];

describe('rowsToExport / exportToRows', () => {
  const doc = rowsToExport(course, modules, lessons);
  const rows = exportToRows(doc);

  it('orders modules and lessons by position', () => {
    expect(doc.modules.map((m) => m.title)).toEqual(['Modul ett', 'Modul två']);
    expect(doc.modules[0].lessons.map((l) => l.slug)).toEqual(['video', 'quiz']);
  });

  it('the document validates against the latest schema', () => {
    expect(COURSE_SCHEMAS[CURRENT_VERSION].safeParse(JSON.parse(JSON.stringify(doc))).success).toBe(true);
  });

  it('all columns marked "export" survive a round trip', () => {
    for (const [col, d] of Object.entries(COURSE_COLUMNS)) {
      if (d === 'export') expect(rows.course).toHaveProperty(col, (course as Record<string, unknown>)[col]);
    }
    const m1 = modules.find((m) => m.id === 'm2')!;
    for (const [col, d] of Object.entries(MODULE_COLUMNS)) {
      if (d !== 'export') continue;
      expect(rows.modules[1].module).toHaveProperty(col, (m1 as Record<string, unknown>)[col]);
    }
    const video = lessons[0];
    for (const [col, d] of Object.entries(LESSON_COLUMNS)) {
      if (d !== 'export') continue;
      expect(rows.modules[0].lessons[0]).toHaveProperty(col, (video as Record<string, unknown>)[col]);
    }
  });

  it('columns marked "exclude" are not included', () => {
    expect(rows.course.is_published).toBe(false);
    expect(rows.course).not.toHaveProperty('discord_category_id');
    expect(rows.modules[1].module).not.toHaveProperty('discord_role_id');
    expect(rows.modules[0].lessons[0]).not.toHaveProperty('discord_thread_id');
  });

  it('quiz goes there and back', () => {
    const q = rows.modules[0].lessons[1];
    expect(JSON.parse(q.content!)).toEqual(quiz);
  });

  it('the webinar\'s date and live link are excluded, the recording is kept', () => {
    const w = rows.modules[1].lessons[0];
    expect(w.webinar_starts_at).toBeNull();
    expect(w.webinar_live_url).toBeNull();
    expect(w.webinar_recorded_url).toBe('https://youtu.be/abc');
    expect(JSON.stringify(doc)).not.toContain('zoom.us');
  });

  it('export → import → export gives the same document', () => {
    const again = rowsToExport(
      { ...course, ...rows.course } as CourseRow,
      rows.modules.map((m, i) => ({ ...m.module, id: `n${i}`, course_id: 'c' }) as ModuleRow),
      rows.modules.flatMap((m, i) => m.lessons.map((l) => ({ ...l, id: 'x', module_id: `n${i}` }) as LessonRow)),
    );
    expect(again).toEqual(doc);
  });
});

describe('unknown lesson types and keys', () => {
  it('an unknown type never becomes a text lesson', () => {
    const doc = rowsToExport(course, modules, [...lessons, lesson({ id: 'z', module_id: 'm1', position: 5, content_type: 'enkat', title: 'Enkät', slug: 'enkat' })]);
    expect(findUnknownLessonTypes(doc)).toEqual([{ moduleTitle: 'Modul ett', lessonTitle: 'Enkät', type: 'enkat' }]);
    expect(withoutUnknownLessonTypes(doc).modules[0].lessons.map((l) => l.slug)).toEqual(['video', 'quiz']);
  });

  it('findUnknownKeys finds keys that the schema strips', () => {
    const raw = { ...JSON.parse(JSON.stringify(rowsToExport(course, modules, lessons))), nyttFalt: 1 };
    raw.modules[0].lessons[0].framtid = true;
    const parsed = COURSE_SCHEMAS[1].parse(raw);
    expect(findUnknownKeys(raw, parsed).sort()).toEqual(['modules[0].lessons[0].framtid', 'nyttFalt']);
  });

  it('an older file without newer optional fields gets default values', () => {
    const minimal = { title: 'T', slug: 't', modules: [{ title: 'M', lessons: [{ title: 'L', slug: 'l', type: 'text' }] }] };
    const d = COURSE_SCHEMAS[1].parse(minimal);
    expect(d.pricing.currency).toBe('SEK');
    expect(d.modules[0].lessons[0].reflection.enabled).toBe(false);
  });

  it('rejects javascript: URLs', () => {
    const bad = { title: 'T', slug: 't', modules: [{ title: 'M', lessons: [{ title: 'L', slug: 'l', type: 'video', videoUrl: 'javascript:alert(1)' }] }] };
    expect(COURSE_SCHEMAS[1].safeParse(bad).success).toBe(false);
  });
});
