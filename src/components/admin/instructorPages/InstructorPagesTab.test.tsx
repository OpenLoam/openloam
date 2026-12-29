import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { toast } from 'sonner';
import { hasUnsavedForms } from '@/lib/leaveGuard';

const UID = 'a0000000-0000-4000-8000-000000000002';
const role = vi.hoisted(() => ({ isAdmin: false, isInstructor: true }));
const db = vi.hoisted(() => ({
  page: null as Record<string, unknown> | null, error: null as unknown, saveError: null as unknown,
  writes: [] as [string, unknown][], rpc: vi.fn(async () => ({ data: null, error: null })), upload: vi.fn(async () => ({ error: null as unknown })), remove: vi.fn(async (paths: string[]) => ({ data: paths, error: null })), noRows: false,
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'a0000000-0000-4000-8000-000000000002' }, ...role }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['en', 'sv'] }) }));
vi.mock('@/hooks/useInstructors', () => ({ useInstructors: () => ({ data: { instructors: [{ id: 'a0000000-0000-4000-8000-000000000002' }], links: [] } }) }));
vi.mock('@/lib/instructorScope', () => ({ useMyCourseIds: () => ({ data: [] }) }));
vi.mock('@/lib/prepareImage', async (original) => ({ ...await original<typeof import('@/lib/prepareImage')>(), prepareImage: async (f: File) => f }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: db.rpc,
    storage: { from: () => ({
      upload: db.upload, remove: db.remove, getPublicUrl: (p: string) => ({ data: { publicUrl: `https://db.test/${p}` } }),
      list: async () => ({ data: [{ id: '1', name: 'photo-1.jpg' }], error: null }),
    }) },
    from: (table: string) => {
      let answer: unknown = table === 'profiles' ? { data: { name: 'Ina Berg' }, error: null } : { data: db.page, error: db.error };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order']) chain[m] = () => chain;
      for (const m of ['insert', 'update', 'delete']) {
        chain[m] = (row: unknown) => {
          db.writes.push([m, row]);
          if (!db.saveError && !db.noRows) db.page = m === 'delete' ? null : { user_id: UID, is_public: false, ...db.page, ...(row as object) };
          answer = db.saveError ? { data: null, error: db.saveError } : { data: db.noRows ? [] : [db.page ?? { user_id: UID }], error: null };
          return chain;
        };
      }
      chain.maybeSingle = async () => answer;
      chain.then = (ok: (v: { data: unknown }) => unknown) => {
        const a = answer as { data: unknown };
        return Promise.resolve(a.data === db.page ? { ...a, data: db.page ? [db.page] : [] } : a).then(ok);
      };
      return chain;
    },
  },
}));

import { InstructorPagesTab } from './InstructorPagesTab';

const saved = {
  user_id: UID, slug: 'ina', display_name: 'Ina', bio: 'Hello', language: 'en', photo_path: null, website_url: null, social_links: [], is_public: false,
};
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><InstructorPagesTab /></MemoryRouter></QueryClientProvider>);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the instructor writes their page', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    Object.assign(role, { isAdmin: false, isInstructor: true });
    Object.assign(db, { page: null, error: null, saveError: null, noRows: false, writes: [] });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => {};
  });

  it('writes the text in several languages, and keeps the first one first', async () => {
    db.page = { ...saved, bio_translations: { fi: 'Moi' } }; // a language the site does not offer now
    show();
    expect((await screen.findByLabelText('About you') as HTMLTextAreaElement).value).toBe('Hello');
    expect(screen.getByRole('button', { name: 'English' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Svenska' }));
    const text = screen.getByLabelText('About you') as HTMLTextAreaElement;
    expect([text.value, text.lang]).toEqual(['', 'sv']);
    expect(text).toHaveAccessibleDescription(/see the one in English/);
    expect(hasUnsavedForms()).toBe(false); // only looking
    type('About you', ' Hej ');
    expect(screen.getAllByText('Hej').at(-1)).toBeInTheDocument(); // the preview follows
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(db.writes[0][1]).toMatchObject({ bio: 'Hello', language: 'en', bio_translations: { sv: 'Hej', fi: 'Moi' } });
    expect(hasUnsavedForms()).toBe(false);
    // Without the first text, another one becomes the first.
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    type('About you', '');
    save();
    await waitFor(() => expect(db.writes).toHaveLength(2));
    const row = db.writes[1][1] as { bio: string; language: string; bio_translations: Record<string, string> };
    expect(row.bio_translations).not.toHaveProperty(row.language);
    expect({ ...row.bio_translations, [row.language]: row.bio }).toEqual({ sv: 'Hej', fi: 'Moi' });
  });

  it('before the migration: saves as before, and says why a second language cannot be saved', async () => {
    db.page = { ...saved };
    show();
    await screen.findByLabelText('About you');
    type('About you', 'New');
    save();
    await waitFor(() => expect(db.writes).toHaveLength(1));
    expect(db.writes[0][1]).not.toHaveProperty('bio_translations');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Svenska' }));
    type('About you', 'Hej');
    db.saveError = { code: 'PGRST204', message: 'no column' };
    save();
    expect((await screen.findByRole('alert')).textContent).toBe('Instructor pages work once the database has been updated.');
    expect((screen.getByLabelText('About you') as HTMLTextAreaElement).value).toBe('Hej');
  });

  it('is off by default, and stays off unless the instructor turns it on', async () => {
    show();
    expect((await screen.findByLabelText('Name') as HTMLInputElement).value).toBe('Ina Berg');
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    expect(hasUnsavedForms()).toBe(false);
    type('Name', 'Ina B');
    expect((screen.getByLabelText('Address') as HTMLInputElement).value).toBe('ina-b');
    type('Website', 'example.com');
    expect(hasUnsavedForms()).toBe(true);
    save();
    await waitFor(() => expect(db.writes).toEqual([['insert', {
      user_id: UID, slug: 'ina-b', display_name: 'Ina B', bio: '', language: 'en', photo_path: null, website_url: 'https://example.com/', social_links: [],
    }]]));
    await waitFor(() => expect(hasUnsavedForms()).toBe(false));
  });

  it('turns the page on with an update that never names the owner', async () => {
    db.page = { ...saved };
    show();
    fireEvent.click(await screen.findByRole('switch'));
    expect(db.writes).toEqual([]); // nothing before Save
    save();
    await waitFor(() => expect(db.writes).toHaveLength(1));
    expect(db.writes[0][0]).toBe('update');
    expect(db.writes[0][1]).toMatchObject({ is_public: true, slug: 'ina' });
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true'));
    expect(db.writes[0][1]).not.toHaveProperty('user_id');
    expect(await screen.findByRole('link', { name: 'Open page' })).toBeTruthy();
  });

  it('does not undo a takedown: a save sends the switch only when it was changed, and the switch follows the row', async () => {
    db.page = { ...saved, is_public: true };
    show();
    expect((await screen.findByRole('switch')).getAttribute('aria-checked')).toBe('true');
    db.page = { ...saved, is_public: false }; // an admin takes the page down while the form is open
    type('About you', 'New text');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('switch')); // changed and changed back: no choice
    save();
    await waitFor(() => expect(db.writes).toHaveLength(1));
    expect(db.writes[0][1]).toMatchObject({ bio: 'New text' });
    expect(db.writes[0][1]).not.toHaveProperty('is_public');
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'));
    expect(toast.success).toHaveBeenCalledWith('Saved. Your page is not shown to others.');
    expect(hasUnsavedForms()).toBe(false);
  });

  it('says so when nothing was deleted, and keeps the form', async () => {
    db.page = { ...saved };
    db.noRows = true;
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete page' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete page' }).at(-1)!);
    expect(await screen.findByText(/could not be deleted/)).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
    expect((screen.getByLabelText('About you') as HTMLTextAreaElement).value).toBe('Hello');
  });

  it('refuses links that are not web addresses and says when the address is taken', async () => {
    db.page = { ...saved };
    show();
    await screen.findByLabelText('Website');
    type('Website', 'javascript:alert(1)');
    save();
    expect(screen.getByRole('alert').textContent).toMatch(/not a web address/);
    expect(db.writes).toEqual([]);
    type('Website', '');
    db.saveError = { code: '23505', message: 'duplicate' };
    save();
    expect(await screen.findByText(/already taken/)).toBeTruthy();
  });

  it('uploads the photo on Save, in the own folder, and removes the earlier one', async () => {
    db.page = { ...saved, photo_path: `instructors/${UID}/profile/photo-1.jpg` };
    const { container } = show();
    await screen.findByRole('button', { name: 'Change photo' });
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'Me at Home.JPG', { type: 'image/jpeg' })] } });
    expect(db.upload).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(db.remove).toHaveBeenCalledWith([`instructors/${UID}/profile/photo-1.jpg`]));
    const path = (db.upload.mock.calls[0] as unknown[])[0] as string;
    expect(path).toMatch(new RegExp(`^instructors/${UID}/profile/photo-[0-9]+\\.jpg$`));
    expect(db.writes[0][1]).toMatchObject({ photo_path: path });
  });

  it('says so when the database has not been updated', async () => {
    db.error = { code: 'PGRST205' };
    show();
    expect(await screen.findByText(/once the database has been updated/)).toBeTruthy();
  });

  it('gives an admin the list and a way to take a page down, but no form', async () => {
    Object.assign(role, { isAdmin: true, isInstructor: false });
    db.page = { ...saved, is_public: true };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Take down' }));
    expect(db.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Take down' }).at(-1)!);
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith('hide_instructor_page', { p_user: UID }));
    expect(screen.queryByLabelText('Website')).toBeNull();
  });
});
