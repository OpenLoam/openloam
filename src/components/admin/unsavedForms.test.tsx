import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import '@/i18n';
import { hasUnsavedForms } from '@/lib/leaveGuard';

const answer = vi.hoisted(() => ({ error: null as { message: string } | null }));
vi.mock('@/integrations/supabase/client', () => {
  const result = () => Promise.resolve({ data: [], error: answer.error });
  const table = { update: () => ({ eq: result }), upsert: result };
  return { supabase: { from: () => table } };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: true, user: { id: 'u' } }) }));
vi.mock('@/hooks/useRetention', () => ({
  RETENTION_QUERY_KEY: ['retention'], useRetention: () => ({ retention: { leadsMonths: 24, logsMonths: 12 }, isLoaded: true }),
}));

import { LeaveGuard } from '@/components/LeaveGuard';
import { LessonDialog } from './courses/LessonDialog';
import { RetentionSettings } from './RetentionSettings';
import type { LessonForEdit } from './courses/types';

const lesson = {
  id: 'l', module_id: 'm', title: 'First', content_type: 'video', video_url: null, content: null, content_html: null, attachments: null,
} as unknown as LessonForEdit;
const show = (form: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><BrowserRouter><LeaveGuard>{form}</LeaveGuard></BrowserRouter></QueryClientProvider>,
);
const question = () => screen.queryByRole('alertdialog');
beforeEach(() => { answer.error = null; });

it('lesson dialog: every way out asks, a failed save stays unsaved, a successful one closes', async () => {
  const onClose = vi.fn();
  show(<LessonDialog open onClose={onClose} moduleId="m" nextPosition={0} editingLesson={lesson} />);
  expect(hasUnsavedForms()).toBe(false);
  fireEvent.change(screen.getByDisplayValue('First'), { target: { value: 'Second' } });
  for (const name of ['Cancel', 'Close']) {
    fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  }
  expect(onClose).not.toHaveBeenCalled();

  answer.error = { message: 'no' };
  fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
  await screen.findByText('no');
  expect(hasUnsavedForms()).toBe(true);

  answer.error = null;
  fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(question()).toBeNull();
});

it('a settings card: saved, typed back and failed', async () => {
  show(<RetentionSettings />);
  const field = screen.getAllByRole('spinbutton')[0];
  fireEvent.change(field, { target: { value: '30' } });
  expect(hasUnsavedForms()).toBe(true);
  fireEvent.change(field, { target: { value: '24' } });
  expect(hasUnsavedForms()).toBe(false);
  fireEvent.change(field, { target: { value: '30' } });
  answer.error = { message: 'no' };
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(screen.getByRole('button')).toBeEnabled());
  expect(hasUnsavedForms()).toBe(true);
  answer.error = null;
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(hasUnsavedForms()).toBe(false));
});
