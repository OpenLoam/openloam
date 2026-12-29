import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const h = vi.hoisted(() => ({
  open: true,
  countRows: vi.fn(),
  deleteCohort: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: h.toastError, success: vi.fn() } }));
vi.mock('@/lib/cohortDeletion', () => ({ countCohortEnrollments: h.countRows, deleteCohort: h.deleteCohort }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: () => (table === 'cohorts'
          ? {
            order: async () => ({
              data: [{
                id: 'ch1', name: 'Spring', start_date: '2026-01-10', end_date: null, drip_base: 'cohort_start',
                self_paced: false, max_participants: null, enrollment_open: h.open, is_default: false,
              }],
              error: null,
            }),
          }
          : { in: async () => ({ count: null, error: { message: 'x' } }) }),
      }),
    }),
  },
}));

import { CohortsSection } from './CohortsSection';

const text = (key: string, opts?: Record<string, unknown>) => i18n.t(`admin:cohorts.${key}`, opts) as string;

async function clickDelete() {
  render(<QueryClientProvider client={new QueryClient()}><CohortsSection courseId="c1" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: text('deleteLabel', { name: 'Spring' }) }));
}
const confirm = async () => {
  await screen.findByText(text('confirmDelete'));
  fireEvent.click(screen.getByRole('button', { name: i18n.t('admin:common.delete') as string }));
};

describe('deleting a cohort', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    h.open = true;
    h.countRows.mockResolvedValue(0);
    h.deleteCohort.mockResolvedValue({ status: 'deleted' });
  });

  it('a failing participant count in the list is not shown as zero', async () => {
    render(<QueryClientProvider client={new QueryClient()}><CohortsSection courseId="c1" /></QueryClientProvider>);
    await screen.findByText('Spring');
    expect(screen.queryByText(i18n.t('admin:courses.participantCount', { count: 0 }) as string)).toBeNull();
  });

  it('with enrolments: says how many, suggests closing it, and never tries to delete', async () => {
    h.countRows.mockResolvedValue(3);
    await clickDelete();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('It has 3 enrolments.');
    expect(dialog).toHaveTextContent(text('blockedClose'));
    expect(screen.queryByRole('button', { name: i18n.t('admin:common.delete') as string })).toBeNull();
    expect(h.deleteCohort).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: text('edit') }));
    expect(await screen.findByLabelText(text('enrollmentOpen'))).toBeInTheDocument();
  });

  it('an already closed cohort gets no advice to close it', async () => {
    h.open = false;
    h.countRows.mockResolvedValue(1);
    await clickDelete();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('It has 1 enrolment.');
    expect(dialog).toHaveTextContent(text('blockedAlreadyClosed'));
  });

  it('an empty cohort is deleted after confirmation', async () => {
    await clickDelete();
    await confirm();
    await waitFor(() => expect(h.deleteCohort).toHaveBeenCalledWith('ch1'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('a failing count is shown and does not lead to the delete dialog', async () => {
    h.countRows.mockRejectedValue(new Error('timeout'));
    await clickDelete();
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith(text('countFailed', { msg: 'timeout' })));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('someone enrols while the dialog is open: explains instead of deleting', async () => {
    h.deleteCohort.mockResolvedValue({ status: 'in_use', count: null });
    await clickDelete();
    await confirm();
    await screen.findByText(text('blockedTitle', { name: 'Spring' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(text('blockedUnknown'));
  });

  it.each([
    [{ status: 'not_deleted' }, () => text('notDeleted')],
    [{ status: 'error', message: 'permission denied' }, () => text('deleteFailed', { msg: 'permission denied' })],
  ])('shows %o', async (result, message) => {
    h.deleteCohort.mockResolvedValue(result);
    await clickDelete();
    await confirm();
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith(message()));
  });
});

const deleteButton = () => screen.getByRole('button', { name: text('deleteLabel', { name: 'Spring' }) });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('focus after the cohort dialogs', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    h.open = true;
    h.countRows.mockResolvedValue(0);
    h.deleteCohort.mockResolvedValue({ status: 'deleted' });
  });

  it('cancelling returns to the delete button', async () => {
    await clickDelete();
    await screen.findByRole('alertdialog');
    press(i18n.t('admin:common.cancel') as string);
    await waitFor(() => expect(deleteButton()).toHaveFocus());
  });

  it('closing the explanation returns to the delete button', async () => {
    h.countRows.mockResolvedValue(3);
    await clickDelete();
    await screen.findByRole('alertdialog');
    press(i18n.t('admin:common.close') as string);
    await waitFor(() => expect(deleteButton()).toHaveFocus());
  });

  it('a deleted cohort moves focus to New cohort, since its own button disappears', async () => {
    await clickDelete();
    await confirm();
    await waitFor(() => expect(screen.getByRole('button', { name: text('new') })).toHaveFocus());
  });

  it('a failed delete returns to the delete button', async () => {
    h.deleteCohort.mockResolvedValue({ status: 'error', message: 'x' });
    await clickDelete();
    await confirm();
    await waitFor(() => expect(deleteButton()).toHaveFocus());
  });

  it('Edit cohort keeps focus in the edit dialog', async () => {
    h.countRows.mockResolvedValue(3);
    await clickDelete();
    await screen.findByRole('alertdialog');
    const focus = vi.spyOn(screen.getByLabelText(text('deleteLabel', { name: 'Spring' })), 'focus');
    press(text('edit'));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await new Promise((r) => setTimeout(r, 20)); // Radix restores focus in a timeout
    expect(focus).not.toHaveBeenCalled();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('handing over to the explanation keeps focus there, and closing it returns to the delete button', async () => {
    h.deleteCohort.mockResolvedValue({ status: 'in_use', count: 2 });
    await clickDelete();
    const button = screen.getByLabelText(text('deleteLabel', { name: 'Spring' }));
    await screen.findByText(text('confirmDelete'));
    const focus = vi.spyOn(button, 'focus');
    await confirm();
    await screen.findByText(text('blockedTitle', { name: 'Spring' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(focus).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
    press(i18n.t('admin:common.close') as string);
    await waitFor(() => expect(deleteButton()).toHaveFocus());
  });
});

describe('the text while the cohort dialogs animate out', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    h.open = true;
    // jsdom has no animations: pretend there is an exit animation, so that Radix keeps the dialog mounted.
    const original = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = original(el, pseudo);
      Object.defineProperty(style, 'animationName', {
        configurable: true,
        get: () => (el.getAttribute('data-state') === 'closed' ? 'exit' : 'enter'),
      });
      return style;
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    [3, 'close'],
    [0, 'cancel'],
  ])('with %i enrolments the text is unchanged after %s', async (count, button) => {
    h.countRows.mockResolvedValue(count);
    await clickDelete();
    const dialog = await screen.findByRole('alertdialog');
    const before = dialog.textContent;
    expect(before).toContain('Spring');
    press(i18n.t(`admin:common.${button}`) as string);
    await waitFor(() => expect(dialog).toHaveAttribute('data-state', 'closed'));
    expect(dialog).toBeInTheDocument();
    expect(dialog.textContent).toBe(before);
  });
});
