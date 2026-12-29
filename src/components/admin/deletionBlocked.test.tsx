import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import type { Course } from '@/components/admin/types';

const m = vi.hoisted(() => ({ remove: vi.fn(), toastError: vi.fn(), services: [] as unknown[], events: [] as unknown[] }));
vi.mock('sonner', () => ({ toast: { error: m.toastError, success: vi.fn() } }));
vi.mock('@/lib/purchasedItemDeletion', () => ({ deletePurchasableItem: m.remove }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: true, isInstructor: false, canManageCourses: true, loading: false }) }));
vi.mock('./courses/CohortsSection', () => ({ CohortsSection: () => null }));
vi.mock('./courses/CourseDiscordSection', () => ({ CourseDiscordSection: () => null }));
vi.mock('./courses/CourseDialog', () => ({ CourseDialog: ({ open, course }: { open: boolean; course: Course | null }) => (open ? <p>Editing {course?.title}</p> : null) }));
vi.mock('@/components/admin/CourseExportImport', () => ({ ExportCourseButton: () => null, ImportCourseButton: () => null }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: [], error: null }),
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const k of ['select', 'eq', 'order', 'in']) chain[k] = () => chain;
      chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === 'services' ? m.services : table === 'events' ? m.events : [], error: null }).then(ok);
      return chain;
    },
  },
}));

import { CoursesTab } from './CoursesTab';
import { ServicesTab } from './ServicesTab';
import { EventsTab } from './EventsTab';

const course = (is_published: boolean) => ({
  id: 'c1', title: 'Pottery', slug: 'pottery', is_free: false, price_cents: 100, currency: 'SEK', is_published,
  language: 'en', enrollment_count: 0, modules: [],
}) as unknown as Course;

const show = (ui: JSX.Element) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>,
);
const deleteCourse = (published = true) => {
  show(<CoursesTab courses={[course(published)]} isLoading={false} />);
  fireEvent.click(screen.getByTitle('Delete course'));
};

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  m.services = [{ id: 's1', title: 'Coaching', slug: 'coaching', is_published: true, sort_order: 0, category_id: null, translations: {} }];
  m.events = [{ id: 'e1', title: 'Clay night', event_type: 'single', recurrence_rule: null, recurrence_day: null, duration_minutes: 60, start_time: '2027-03-01T18:00:00Z', end_time: null, location_type: 'online', location_name: null, max_participants: null, is_published: true }];
  await i18n.changeLanguage('en');
});

describe('Deleting a course that has purchases', () => {
  it('says why, suggests unpublishing and opens the course', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_purchases' });
    deleteCourse();
    const dialog = await screen.findByRole('alertdialog', { name: 'The course "Pottery" cannot be deleted' });
    expect(m.remove).toHaveBeenCalledWith('courses', 'c1');
    expect(dialog).toHaveTextContent('accounting records');
    expect(dialog).toHaveTextContent('Unpublish it instead');
    expect(dialog).toHaveTextContent('also to those who have bought it');
    fireEvent.click(screen.getByRole('button', { name: 'Edit course' }));
    expect(await screen.findByText('Editing Pottery')).toBeInTheDocument();
    expect(m.toastError).not.toHaveBeenCalled();
  });

  it('gives focus back to the delete button when it is closed', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_purchases' });
    deleteCourse();
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByTitle('Delete course')).toHaveFocus());
  });

  it('does not suggest unpublishing what is already unpublished', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_purchases' });
    deleteCourse(false);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('It is already unpublished');
    expect(dialog).not.toHaveTextContent('Unpublish it instead');
  });

  it('explains a payment that is not finished', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_open_payment' });
    deleteCourse();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('payment for it that is not finished');
  });

  it('shows other errors, and nothing after a deletion', async () => {
    m.remove.mockResolvedValue({ status: 'error', message: 'offline' });
    deleteCourse();
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith('Could not delete the course: offline'));
    m.toastError.mockClear();
    m.remove.mockResolvedValue({ status: 'deleted' });
    await waitFor(() => expect(screen.getByTitle('Delete course')).toBeEnabled());
    fireEvent.click(screen.getByTitle('Delete course'));
    await waitFor(() => expect(m.remove).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTitle('Delete course')).toBeEnabled());
    expect(m.toastError).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('Deleting a service that has purchases', () => {
  it('says why, suggests unpublishing and opens the service', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_purchases' });
    show(<ServicesTab />);
    const row = (await screen.findByText('Coaching')).closest('.border') as HTMLElement;
    fireEvent.click(row.querySelector('.lucide-trash2, .lucide-trash-2')!.closest('button')!);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'The service "Coaching" cannot be deleted' });
    expect(m.remove).toHaveBeenCalledWith('services', 's1');
    expect(dialog).toHaveTextContent('Unpublish it instead');
    fireEvent.click(screen.getByRole('button', { name: 'Edit service' }));
    expect(await screen.findByRole('dialog', { name: 'Edit service' })).toBeInTheDocument();
  });
});

describe('Deleting an event that has paid sign-ups', () => {
  const deleteEvent = async () => {
    show(<EventsTab />);
    fireEvent.click(await screen.findByTitle('Delete event'));
  };

  it('says why, suggests unpublishing and opens the event', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_purchases' });
    await deleteEvent();
    const dialog = await screen.findByRole('alertdialog', { name: 'The event "Clay night" cannot be deleted' });
    expect(m.remove).toHaveBeenCalledWith('events', 'e1');
    expect(dialog).toHaveTextContent('accounting records');
    expect(dialog).toHaveTextContent('Unpublish it instead');
    expect(dialog).toHaveTextContent('no reminders are sent');
    fireEvent.click(screen.getByRole('button', { name: 'Edit event' }));
    expect(await screen.findByRole('dialog', { name: 'Edit event' })).toBeInTheDocument();
    expect(m.toastError).not.toHaveBeenCalled();
  });

  it('explains a payment that is not finished, and gives focus back', async () => {
    m.remove.mockResolvedValue({ status: 'blocked', reason: 'has_open_payment' });
    await deleteEvent();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('payment for it that is not finished');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByTitle('Delete event')).toHaveFocus());
  });

  it('shows other errors, which were silent before', async () => {
    m.remove.mockResolvedValue({ status: 'error', message: 'offline' });
    await deleteEvent();
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith('Could not delete the event: offline'));
  });

  it('does nothing when the question is answered with no', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await deleteEvent();
    expect(m.remove).not.toHaveBeenCalled();
  });
});
