import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

const m = vi.hoisted(() => ({ duplicateLesson: vi.fn(), toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: m.toastError, success: vi.fn() } }));
vi.mock('@/lib/courseExport/duplicate', async (original) => ({
  ...(await original<typeof import('@/lib/courseExport/duplicate')>()),
  duplicateLesson: m.duplicateLesson,
}));
vi.mock('@/integrations/supabase/client', () => {
  const q = { select: () => q, eq: () => q, order: async () => ({ data: [{ id: 'l1', title: 'Intro', position: 0, content_type: 'text' }], error: null }) };
  return { supabase: { from: () => q } };
});

import { CopyError } from '@/lib/courseExport/duplicate';
import { ModuleLessons } from './ModuleTree';

describe('Duplicate lesson in the course tab', () => {
  let client: QueryClient;
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
    client = new QueryClient();
  });
  const click = async () => {
    render(<QueryClientProvider client={client}><MemoryRouter><ModuleLessons moduleId="m1" onDelete={() => {}} onEdit={() => {}} /></MemoryRouter></QueryClientProvider>);
    const button = await screen.findByTitle('Duplicate lesson');
    fireEvent.click(button);
    return button;
  };

  it('copies the lesson, blocks a second copy meanwhile, and updates the lists', async () => {
    let finish!: () => void;
    m.duplicateLesson.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const button = await click();
    await waitFor(() => expect(button).toBeDisabled());
    // Also in a list mounted meanwhile (the module collapsed and expanded again).
    const again = render(<QueryClientProvider client={client}><MemoryRouter><ModuleLessons moduleId="m1" onDelete={() => {}} onEdit={() => {}} /></MemoryRouter></QueryClientProvider>);
    expect((await within(again.container).findByTitle('Duplicate lesson'))).toBeDisabled();
    again.unmount();
    expect(m.duplicateLesson).toHaveBeenCalledWith('l1', i18n.t('admin:common.copySuffix'));
    finish();
    await waitFor(() => expect(button).toBeEnabled());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-lessons', 'm1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-courses'] });
    expect(m.toastError).not.toHaveBeenCalled();
  });

  it.each([
    [false, 'Could not duplicate "Intro". No copy was left behind. boom'],
    [true, 'Look for it in the module and delete it. boom'],
  ])('shows the error (copy left behind: %s)', async (leftover, text) => {
    m.duplicateLesson.mockRejectedValue(new CopyError('boom', leftover));
    await click();
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith(expect.stringContaining(text)));
  });
});
