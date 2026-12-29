import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({ page: null as object | null, error: null as object | null, remove: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: db.page, error: db.error }) }) }) }) },
}));
vi.mock('@/lib/instructorPages', async (original) => ({
  ...await original<typeof import('@/lib/instructorPages')>(), deleteOwnInstructorPage: db.remove, instructorPhotoUrl: () => null,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));

import { OwnInstructorPage } from './OwnInstructorPage';

const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><p>Profile</p><OwnInstructorPage userId="u" /></MemoryRouter></QueryClientProvider>);
const confirm = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Delete page' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete page' }).at(-1)!);
};

describe('the instructor page in the profile', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    Object.assign(db, { page: { user_id: 'u', display_name: 'Ina', bio: 'Hello', language: 'en', photo_path: null, website_url: null, social_links: [], is_public: false }, error: null });
  });

  it('shows what is saved, whatever role the person has, and deletes it', async () => {
    db.remove.mockImplementation(async () => { db.page = null; });
    show();
    expect(await screen.findByText('Hello')).toBeTruthy();
    expect(db.remove).not.toHaveBeenCalled();
    await confirm();
    await waitFor(() => expect(db.remove).toHaveBeenCalledWith('u'));
    await waitFor(() => expect(screen.queryByText('Hello')).toBeNull());
  });

  it('says so when it could not be deleted', async () => {
    db.remove.mockRejectedValue(new Error('not_deleted'));
    show();
    await confirm();
    expect(await screen.findByText(/could not be deleted/)).toBeTruthy();
    expect(screen.getByText('Hello')).toBeTruthy();
  });

  it.each([[null], [{ code: 'PGRST205' }]])('shows nothing without a page (error: %o)', async (error) => {
    Object.assign(db, { page: null, error });
    const { container } = show();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe('<p>Profile</p>');
  });
});
