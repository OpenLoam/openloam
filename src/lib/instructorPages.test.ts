import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  rpc: vi.fn(), list: vi.fn(), remove: vi.fn(async (paths: string[]) => ({ data: paths as unknown[], error: null as unknown })), deleted: { data: [{}] as unknown[], error: null as unknown }, deletes: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: api.rpc, storage: { from: () => ({ list: api.list, remove: api.remove }) },
    from: () => ({ delete: () => ({ eq: () => ({ select: async () => { api.deletes(); return api.deleted; } }) }) }),
  },
}));

import {
  deleteOwnInstructorPage, fetchCourseInstructors, fetchInstructorPage, fetchInstructorPages, instructorPhotoFolder, linkLabel, normalizeWebUrl,
  removeInstructorPhotos, safeWebUrl, instructorText, instructorTextColumns
} from './instructorPages';

const UID = 'a0000000-0000-4000-8000-000000000002';
const MIGRATION = readFileSync('supabase/migrations/20261227150000_instructor_pages.sql', 'utf8');
beforeEach(() => vi.clearAllMocks());

describe('web addresses', () => {
  it('completes what someone types', () => {
    expect(normalizeWebUrl(' example.com/me ')).toBe('https://example.com/me');
    expect(normalizeWebUrl('http://example.com')).toBe('http://example.com/');
    expect(normalizeWebUrl('https://social.example/@ina?a=b#c')).toBe('https://social.example/@ina?a=b#c');
    expect(normalizeWebUrl('https://räksmörgås.se/å')).toBe('https://xn--rksmrgs-5wao1o.se/%C3%A5');
  });

  it.each([
    '', ' ', 'me', '@ina', 'javascript:alert(1)', 'JavaScript://example.com/%0aalert(1)', 'data:text/html,x', 'mailto:a@example.com', 'ftp://example.com',
    'https://user@example.com', 'https://user:pass@example.com', `https://example.com/${'a'.repeat(300)}`,
  ])('refuses %j', (typed) => expect(normalizeWebUrl(typed)).toBeNull());

  it('links only to http(s), also if something else was saved', () => {
    expect(safeWebUrl('https://example.com')).toBe('https://example.com');
    for (const saved of [null, undefined, '', 'javascript:alert(1)', '/admin', '//example.com', 'https://a@example.com', 'https://example.com/"x', 'x\nhttps://example.com']) {
      expect(safeWebUrl(saved)).toBeNull();
    }
  });

  it('has the same rule as the database', () => {
    const sql = /l ~\* '(\^https[^']+)'/.exec(MIGRATION)![1];
    const source = readFileSync('src/lib/instructorPages.ts', 'utf8');
    const ts = /const WEB_LINK = \/(.+)\/i;/.exec(source)![1];
    expect(ts.replace(/\\\//g, '/').replace('\\s', '[:space:]')).toBe(sql);
  });

  it('names well-known sites by their exact host, others by the host', () => {
    expect(linkLabel('https://www.linkedin.com/in/ina')).toBe('LinkedIn');
    expect(linkLabel('https://social.example/@ina')).toBe('social.example');
    expect(linkLabel('https://linkedin.com.evil.example/')).toBe('linkedin.com.evil.example');
    expect(linkLabel('https://constructor/')).toBe('constructor');
  });
});

describe('reading', () => {
  it('counts a database without the migration as no pages', async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect(await fetchInstructorPages()).toEqual([]);
    expect(await fetchInstructorPage('ina')).toBeNull();
    expect(await fetchCourseInstructors('c')).toEqual([]);
  });

  it('does not hide other errors', async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: '500' } });
    await expect(fetchInstructorPage('ina')).rejects.toEqual({ code: '500' });
  });

  it('never asks for an address that cannot exist', async () => {
    expect(await fetchInstructorPage('../x')).toBeNull();
    expect(api.rpc).not.toHaveBeenCalled();
  });
});

describe('photos', () => {
  it('are in the folder that the database and the account deletion expect', () => {
    expect(instructorPhotoFolder(UID)).toBe(`instructors/${UID}/profile`);
    expect(MIGRATION).toContain("'^instructors/' || user_id::text || '/profile/");
    expect(readFileSync('supabase/functions/delete-account/index.ts', 'utf8')).toContain('`instructors/${uid}/profile`');
  });

  it('removes earlier photos, but not the one in use nor other files', async () => {
    api.list.mockResolvedValue({ data: ['photo-1.jpg', 'photo-2.png', '170-photo-1.jpg', 'notes.pdf'].map((name) => ({ id: name, name })), error: null });
    await removeInstructorPhotos(UID, `instructors/${UID}/profile/photo-2.png`);
    expect(api.remove).toHaveBeenCalledExactlyOnceWith([`instructors/${UID}/profile/photo-1.jpg`]);
  });

  it('a failed removal is logged, not thrown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.list.mockResolvedValue({ data: null, error: new Error('no') });
    await removeInstructorPhotos(UID);
    expect(warn).toHaveBeenCalled();
  });
});

describe('deleting the own page', () => {
  beforeEach(() => {
    api.list.mockResolvedValue({ data: [{ id: '1', name: 'photo-1.jpg' }], error: null });
    api.deleted = { data: [{ user_id: UID }], error: null };
  });

  it('removes the photo and the row', async () => {
    await deleteOwnInstructorPage(UID);
    expect(api.remove).toHaveBeenCalledWith([`instructors/${UID}/profile/photo-1.jpg`]);
    expect(api.deletes).toHaveBeenCalledOnce();
  });

  it('is a failure when no row was deleted, which the database does not report as an error', async () => {
    api.deleted = { data: [], error: null };
    await expect(deleteOwnInstructorPage(UID)).rejects.toThrow('not_deleted');
  });

  it('keeps the row, so that it can be tried again, when the photo was not removed', async () => {
    api.remove.mockResolvedValueOnce({ data: [], error: null });
    await expect(deleteOwnInstructorPage(UID)).rejects.toThrow('not_removed');
    expect(api.deletes).not.toHaveBeenCalled();
  });
});

describe('the text in several languages', () => {
  const page = { bio: ' Hej ', language: 'sv', bio_translations: { en: 'Hello', de: '  ', fi: 5 } as never };
  it('gives the visitor\'s own language, otherwise the first', () => {
    expect(instructorText(page, 'en')).toEqual({ text: 'Hello', lang: 'en' });
    for (const lang of ['sv', 'de', 'fi', 'fr']) expect(instructorText(page, lang)).toEqual({ text: 'Hej', lang: 'sv' });
    for (const broken of [undefined, null, [], 'x', 1]) expect(instructorText({ ...page, bio_translations: broken as never }, 'en').lang).toBe('sv');
  });
  it('is saved without empty texts and without the first language among the others', () => {
    expect(instructorTextColumns({ sv: ' Hej ', en: 'Hello', de: ' ' }, 'sv')).toEqual({ language: 'sv', bio: 'Hej', bio_translations: { en: 'Hello' } });
    expect(instructorTextColumns({ sv: '', en: 'Hello' }, 'sv')).toEqual({ language: 'en', bio: 'Hello', bio_translations: {} });
    expect(instructorTextColumns({}, 'sv')).toEqual({ language: 'sv', bio: '', bio_translations: {} });
  });
});
