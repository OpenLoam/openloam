import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type Op = { table: string; op: 'select' | 'insert' | 'update' | 'delete'; id?: unknown; values?: unknown };

/** A small in-memory PostgREST: filters, order, cascade from module to lessons, and errors on demand. */
const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as { table: string; op: string; id?: unknown; values?: unknown }[],
  /** Return a message to make an operation fail. `applied` = it is carried out but the answer is lost; `filtered` = RLS hides the row (no error, no rows). */
  fail: (() => null) as (op: { table: string; op: string; id?: unknown; values?: unknown }) => null | { message: string; applied?: boolean; filtered?: boolean },
  afterWrite: () => {},
}));

vi.mock('@/integrations/supabase/client', () => {
  const from = (table: string) => {
    let op = 'select';
    let values: unknown;
    let single = false;
    let order: string | null = null;
    let range: [number, number] | null = null;
    const filters: [string, unknown][] = [];
    const run = () => {
      const rows = h.tables[table];
      const hit = rows.filter((r) => filters.every(([c, v]) => r[c] === v));
      const entry = { table, op, id: filters.find(([c]) => c === 'id')?.[1], values };
      const error = h.fail(entry);
      if (error?.filtered) return { data: [], error: null };
      if (error && !error.applied) return { data: null, error };
      if (op === 'insert') rows.push(...structuredClone([values].flat() as Record<string, unknown>[]));
      if (op === 'update') hit.forEach((r) => Object.assign(r, values));
      if (op === 'delete') {
        h.tables[table] = rows.filter((r) => !hit.includes(r));
        if (table === 'modules') h.tables.lessons = h.tables.lessons.filter((l) => !hit.some((m) => m.id === l.module_id));
      }
      if (op !== 'select') { h.writes.push(entry); h.afterWrite(); }
      if (error) return { data: null, error };
      let data = structuredClone(hit);
      if (order) data.sort((a, b) => (a[order!] as number) - (b[order!] as number));
      if (range) data = data.slice(range[0], range[1] + 1);
      if (single) return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: 'no rows' } };
      return { data, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (v: unknown) => { op = 'insert'; values = v; return q; },
      update: (v: unknown) => { op = 'update'; values = v; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return q; },
      order: (c: string) => { order = c; return q; },
      range: (a: number, b: number) => { range = [a, b]; return q; },
      single: () => { single = true; return q; },
      then: (ok: (r: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
    };
    return q;
  };
  return { supabase: { from } };
});

import { CopyError, duplicateLesson, duplicateModule, planCopy } from './duplicate';
import { LESSON_COLUMNS, MODULE_COLUMNS, type LessonRow, type ModuleRow } from './rows';

// Every column has a value that differs from its default, so that a forgotten one is noticed.
const source: ModuleRow = {
  id: 'orig', course_id: 'c', title: 'Module', position: 1, created_at: '2026-01-01T00:00:00Z',
  available_after_days: 14, available_from: '2026-12-01T00:00:00.000Z', send_reminder_email: true,
  goals_enabled: true, discord_forum_channel_id: 'F', discord_role_id: 'R', discord_role_name: 'N',
};
const fullLesson: LessonRow = {
  id: 'l1', module_id: 'orig', title: 'Webinar', slug: 'webinar', content_type: 'webinar', position: 4,
  content: 'Notes', content_html: '<p>Hi</p>', video_url: 'https://iframe.mediadelivery.net/embed/9/9',
  is_free_preview: true, created_at: '2026-01-01T00:00:00Z', coaching_booking_url: 'https://cal.com/x',
  webinar_starts_at: '2026-12-01T17:00:00Z', webinar_live_url: 'https://zoom.us/j/1',
  webinar_recorded_url: 'https://youtu.be/abc', reflection_enabled: true, reflection_question: 'What did you learn?',
  attachments: [{ name: 'Sheet.pdf', url: 'https://x/sheet.pdf', size: 10, mime: 'application/pdf' }],
  discord_thread_id: 'T', discord_thread_enabled: true,
};
const quiz = JSON.stringify({ questions: [{ id: 'q1', question: 'Q?', options: ['a', 'b'], correctIndex: 1, explanation: '' }] });

const other = (id: string, position: number, course_id = 'c'): Row => ({ ...source, id, position, course_id, title: id });
const order = () =>
  h.tables.modules.filter((m) => m.course_id === 'c').sort((a, b) => (a.position as number) - (b.position as number))
    .map((m) => [m.id === 'orig' || String(m.id).length < 5 ? m.id : 'copy', m.position]);
const copyRow = () => h.tables.modules.find((m) => m.title === 'Module (copy)');
const isCopyMove = (o: { table: string; op: string; id?: unknown }) => o.table === 'modules' && o.op === 'update' && String(o.id).length > 5;

beforeEach(() => {
  h.writes = [];
  h.fail = () => null;
  h.afterWrite = () => {};
  h.tables = {
    modules: [other('a', 0), { ...source }, other('b', 2), other('d', 3), other('x', 2, 'c2')],
    lessons: [
      { ...fullLesson },
      { ...fullLesson, id: 'l2', slug: 'quiz', title: 'Quiz', content_type: 'quiz', content: quiz, position: 7 },
      { ...fullLesson, id: 'l3', module_id: 'b', slug: 'other', title: 'Other' },
    ],
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('duplicateModule: content', () => {
  it('every column marked "export" survives, and no other column is written', async () => {
    const { moduleId } = await duplicateModule('orig', '(copy)');
    const copy = h.tables.modules.find((m) => m.id === moduleId)!;
    const [lesson] = h.tables.lessons.filter((l) => l.module_id === moduleId);

    // Deliberately different in the copy; everything else must be the same.
    const changedModule: Row = { title: 'Module (copy)', position: 2, send_reminder_email: false };
    const changedLesson: Row = { slug: 'webinar-2', position: 0 };
    const check = (registry: Record<string, string>, from: Row, to: Row, changed: Row) => {
      for (const [col, decision] of Object.entries(registry)) {
        if (decision === 'export') {
          expect(from[col], `the sample row needs a value in ${col}`).toBeTruthy();
          expect(to[col], col).toEqual(col in changed ? changed[col] : from[col]);
        } else if (!['id', 'course_id', 'module_id'].includes(col)) {
          expect(to[col] ?? null, col).toBeNull();
        }
      }
    };
    check(MODULE_COLUMNS, source, copy, changedModule);
    check(LESSON_COLUMNS, fullLesson, lesson, changedLesson);
    expect(copy.course_id).toBe('c');
  });

  it('copies all of the module\'s lessons in order, and only those', async () => {
    const { moduleId } = await duplicateModule('orig', '(copy)');
    const lessons = h.tables.lessons.filter((l) => l.module_id === moduleId);
    expect(lessons.map((l) => [l.title, l.position])).toEqual([['Webinar', 0], ['Quiz', 1]]);
    expect(JSON.parse(lessons[1].content as string)).toEqual(JSON.parse(quiz));
    expect(new Set(h.tables.lessons.map((l) => l.slug)).size).toBe(5);
  });

  it('an empty module and a lesson without a slug can be copied', async () => {
    h.tables.lessons = [];
    await duplicateModule('orig', '(copy)');
    expect(copyRow()).toBeTruthy();
    h.tables.lessons = [{ ...fullLesson, module_id: 'a', slug: null }];
    const { moduleId } = await duplicateModule('a', '(copy)');
    expect(h.tables.lessons.find((l) => l.module_id === moduleId)!.slug).toBe('webinar');
  });
});

describe('duplicateModule: position', () => {
  it('lands directly after the original and moves the later modules', async () => {
    await duplicateModule('orig', '(copy)');
    expect(order()).toEqual([['a', 0], ['orig', 1], ['copy', 2], ['b', 3], ['d', 4]]);
    expect(h.tables.modules.find((m) => m.id === 'x')!.position).toBe(2); // another course
  });

  it('writes no other module when there is room or the original is last', async () => {
    h.tables.modules = [{ ...source }, other('b', 5)];
    await duplicateModule('orig', '(copy)');
    expect(order()).toEqual([['orig', 1], ['copy', 2], ['b', 5]]);
    expect(h.writes.filter((w) => w.op === 'update')).toEqual([]);
  });

  it('separates later modules that share a position', () => {
    const plan = planCopy([{ id: 'orig', position: 0 }, { id: 'b', position: 0 }, { id: 'd', position: 0 }, { id: 'e', position: 9 }], 'orig');
    expect(plan.position).toBe(1);
    expect(plan.shifts).toEqual([{ id: 'd', from: 0, to: 3 }, { id: 'b', from: 0, to: 2 }]);
    expect(plan.parking).toBe(10);
  });

  it('no step on the way puts two modules on the same position', async () => {
    h.afterWrite = () => {
      const positions = order().map(([, p]) => p);
      expect(new Set(positions).size).toBe(positions.length);
      expect(order().filter(([id]) => id !== 'copy').map(([id]) => id)).toEqual(['a', 'orig', 'b', 'd']);
    };
    await duplicateModule('orig', '(copy)');
    expect(h.writes.length).toBe(5);
  });
});

describe('duplicateModule: errors', () => {
  const before = [['a', 0], ['orig', 1], ['b', 2], ['d', 3]];
  const failures: [string, (o: Op) => boolean][] = [
    ['the module', (o) => o.table === 'modules' && o.op === 'insert'],
    ['the lessons', (o) => o.table === 'lessons' && o.op === 'insert'],
    ['the first move', (o) => o.op === 'update' && o.id === 'd'],
    ['the second move', (o) => o.op === 'update' && o.id === 'b'],
    ['the copy\'s final place', (o) => isCopyMove(o)],
  ];

  for (const applied of [false, true]) {
    it.each(failures)(`cleans up when %s fails (${applied ? 'the answer is lost' : 'refused'})`, async (_name, match) => {
      let failed = false;
      h.fail = (o) => {
        if (failed || !match(o as Op)) return null;
        failed = true;
        return { message: 'boom', applied };
      };
      const error = await duplicateModule('orig', '(copy)').catch((e) => e);
      expect(error).toBeInstanceOf(CopyError);
      expect(error).toMatchObject({ message: 'boom', leftover: false });
      expect(order()).toEqual(before);
      expect(h.tables.lessons).toHaveLength(3);
    });
  }

  it('says so when the copy cannot be removed, and leaves no shared positions', async () => {
    h.fail = (o) => (o.op === 'delete' || isCopyMove(o) ? { message: `no ${o.op}` } : null);
    await expect(duplicateModule('orig', '(copy)')).rejects.toMatchObject({ message: 'no update', leftover: true });
    expect(order()).toEqual([['a', 0], ['orig', 1], ['b', 3], ['d', 4], ['copy', 5]]);
  });

  it('counts a delete that matches no row as a leftover when the copy was created', async () => {
    h.fail = (o) => {
      if (o.op === 'delete') return { message: '', filtered: true };
      return o.table === 'lessons' && o.op === 'insert' ? { message: 'revoked' } : null;
    };
    await expect(duplicateModule('orig', '(copy)')).rejects.toMatchObject({ message: 'revoked', leftover: true });
    expect(copyRow()).toBeTruthy();
  });

  it('an empty delete is not a leftover when the insert was never confirmed', async () => {
    h.fail = (o) => {
      if (o.op === 'delete') return { message: '', filtered: true };
      return o.table === 'modules' && o.op === 'insert' ? { message: 'refused' } : null;
    };
    await expect(duplicateModule('orig', '(copy)')).rejects.toMatchObject({ message: 'refused', leftover: false });
    expect(order()).toEqual(before);
  });

  it('writes nothing when the lessons cannot be read', async () => {
    h.fail = (o) => (o.table === 'lessons' && o.op === 'select' ? { message: 'unreadable' } : null);
    await expect(duplicateModule('orig', '(copy)')).rejects.toMatchObject({ message: 'unreadable' });
    expect(h.writes).toEqual([]);
  });
});

describe('duplicateLesson', () => {
  const lessons = () => h.tables.lessons.filter((l) => l.module_id === 'orig')
    .sort((a, b) => (a.position as number) - (b.position as number)).map((l) => [l.title, l.position]);

  it('keeps exactly what a copied module\'s lessons keep', async () => {
    const { moduleId } = await duplicateModule('orig', '(copy)');
    const viaModule = h.tables.lessons.filter((l) => l.module_id === moduleId);
    const pick = (row: Row) => Object.fromEntries(Object.entries(row).filter(([k]) => !['id', 'module_id', 'title', 'slug', 'position'].includes(k)));
    for (const [i, id] of ['l1', 'l2'].entries()) {
      const { lessonId } = await duplicateLesson(id, '(copy)');
      const copy = h.tables.lessons.find((l) => l.id === lessonId)!;
      expect(pick(copy)).toEqual(pick(viaModule[i]));
      expect(copy.module_id).toBe('orig');
    }
    const webinar = h.tables.lessons.find((l) => l.title === 'Webinar (copy)')!;
    for (const [col, decision] of Object.entries(LESSON_COLUMNS)) {
      if (decision === 'export' && !['title', 'slug', 'position'].includes(col)) expect(webinar[col], col).toEqual(fullLesson[col as keyof LessonRow]);
    }
    expect(new Set(h.tables.lessons.map((l) => l.slug)).size).toBe(h.tables.lessons.length);
  });

  it('lands directly after the original and moves only the later lessons of the module', async () => {
    h.tables.lessons = [
      { ...fullLesson, position: 0 },
      { ...fullLesson, id: 'l2', slug: 'b', title: 'B', position: 1 },
      { ...fullLesson, id: 'l3', slug: 'c', title: 'C', position: 2 },
      { ...fullLesson, id: 'l4', slug: 'd', title: 'D', position: 1, module_id: 'b' },
    ];
    await duplicateLesson('l1', '(copy)');
    expect(lessons()).toEqual([['Webinar', 0], ['Webinar (copy)', 1], ['B', 2], ['C', 3]]);
    expect(h.tables.lessons.find((l) => l.id === 'l4')!.position).toBe(1);
  });

  it.each([
    ['the insert', (o: Op) => o.op === 'insert'],
    ['a move', (o: Op) => o.op === 'update' && o.id === 'l2'],
  ])('cleans up and reports it when %s fails', async (_name, match) => {
    h.tables.lessons = [{ ...fullLesson, position: 0 }, { ...fullLesson, id: 'l2', slug: 'b', title: 'B', position: 1 }];
    let failed = false;
    h.fail = (o) => {
      if (failed || !match(o as Op)) return null;
      failed = true;
      return { message: 'boom' };
    };
    const error = await duplicateLesson('l1', '(copy)').catch((e) => e);
    expect(error).toBeInstanceOf(CopyError);
    expect(error).toMatchObject({ message: 'boom', leftover: false });
    expect(lessons()).toEqual([['Webinar', 0], ['B', 1]]);
  });

  it('says so when the copy could not be removed', async () => {
    h.fail = (o) => (o.op === 'delete' || (o.op === 'update' && o.id !== 'l2') ? { message: 'no' } : null);
    h.tables.lessons = [{ ...fullLesson, position: 0 }, { ...fullLesson, id: 'l2', slug: 'b', title: 'B', position: 1 }];
    await expect(duplicateLesson('l1', '(copy)')).rejects.toMatchObject({ leftover: true });
  });
});
