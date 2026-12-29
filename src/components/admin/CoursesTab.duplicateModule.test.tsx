import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import type { Course } from '@/components/admin/types';

const m = vi.hoisted(() => ({ duplicateModule: vi.fn(), toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: m.toastError, success: vi.fn() } }));
vi.mock('@/lib/courseExport/duplicate', async (original) => ({
  ...(await original<typeof import('@/lib/courseExport/duplicate')>()),
  duplicateModule: m.duplicateModule,
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ isAdmin: false, isInstructor: true, canManageCourses: true, loading: false }),
}));
vi.mock('./courses/CohortsSection', () => ({ CohortsSection: () => null }));
vi.mock('./courses/CourseDiscordSection', () => ({ CourseDiscordSection: () => null }));
vi.mock('@/components/admin/CourseExportImport', () => ({ ExportCourseButton: () => null, ImportCourseButton: () => null }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));

import { CopyError } from '@/lib/courseExport/duplicate';
import { CoursesTab } from './CoursesTab';

const course = {
  id: 'c1', title: 'Course', slug: 'course', is_free: true, price_cents: 0, currency: 'SEK', is_published: false,
  language: 'en', enrollment_count: 0,
  modules: [{ id: 'm1', course_id: 'c1', title: 'Basics', position: 0, lesson_count: 0, preview_count: 0 }],
} as unknown as Course;

async function duplicate() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(<QueryClientProvider client={client}><CoursesTab courses={[course]} isLoading={false} /></QueryClientProvider>);
  fireEvent.click(screen.getByText('Course').closest('.bg-card')!.querySelector('button')!);
  fireEvent.click(screen.getByTitle('Duplicate module'));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-courses'] }));
}

describe('Duplicate module in the course tab', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  it('copies the module without an error message', async () => {
    m.duplicateModule.mockResolvedValue({ moduleId: 'm2' });
    await duplicate();
    expect(m.duplicateModule).toHaveBeenCalledWith('m1', i18n.t('admin:common.copySuffix'));
    expect(m.toastError).not.toHaveBeenCalled();
  });

  it('modules cannot be dragged, with pointer or keyboard, while a copy is being made', async () => {
    let finish!: (v: { moduleId: string }) => void;
    m.duplicateModule.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<QueryClientProvider client={new QueryClient()}><CoursesTab courses={[course]} isLoading={false} /></QueryClientProvider>);
    fireEvent.click(screen.getByText('Course').closest('.bg-card')!.querySelector('button')!);
    const handle = () => document.querySelector('[aria-roledescription="sortable"]')!;
    expect(handle()).toHaveAttribute('aria-disabled', 'false');

    fireEvent.click(screen.getByTitle('Duplicate module'));
    await waitFor(() => expect(handle()).toHaveAttribute('aria-disabled', 'true'));
    fireEvent.keyDown(handle(), { code: 'Space' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(handle()).not.toHaveAttribute('aria-pressed');

    finish({ moduleId: 'm2' });
    await waitFor(() => expect(handle()).toHaveAttribute('aria-disabled', 'false'));
    fireEvent.keyDown(handle(), { code: 'Space' });
    await waitFor(() => expect(handle()).toHaveAttribute('aria-pressed', 'true'));
  });

  it('shows the error', async () => {
    m.duplicateModule.mockRejectedValue(new CopyError('boom', false));
    await duplicate();
    expect(m.toastError).toHaveBeenCalledWith('Could not duplicate "Basics". No copy was left behind. boom');
  });

  it('says so when the unfinished copy is still there', async () => {
    m.duplicateModule.mockRejectedValue(new CopyError('boom', true));
    await duplicate();
    expect(m.toastError.mock.calls[0][0]).toContain('the unfinished copy could not be removed');
  });
});
