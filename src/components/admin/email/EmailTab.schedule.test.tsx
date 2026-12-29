import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';

const db = vi.hoisted(() => ({ rows: [] as unknown[], calls: [] as { op: string; row?: Record<string, unknown> }[], invoke: vi.fn(), changed: [{ id: 'm1' }] as unknown[] }));

vi.mock('@/integrations/supabase/client', () => {
  const from = (name: string) => {
    const mine = name === 'scheduled_emails';
    let data: unknown[] = mine ? db.rows : [];
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'in', 'order', 'limit']) chain[m] = () => chain;
    for (const op of ['insert', 'update', 'delete']) chain[op] = (row?: Record<string, unknown>) => { if (mine) { db.calls.push({ op, row }); data = db.changed; } return chain; };
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data, count: 0, error: null }).then(ok);
    return chain;
  };
  return { supabase: { from, functions: { invoke: db.invoke }, auth: { getSession: async () => ({ data: { session: null } }) } } };
});
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ senderEmail: 'a@x.test', senderName: 'A', discordBotName: 'bot' }) }));
vi.mock('./EmailAutomations', () => ({ EmailAutomations: () => null }));
vi.mock('./EmailTemplates', () => ({
  EmailTemplates: ({ onApply, onSaved }: { onApply: (tpl: object) => void; onSaved: () => void }) => (
    <>
      <button onClick={() => onApply({ id: 't', subject: 'From template', subject_en: '', html: '<p>t</p>', html_en: '', email_type: 'nyheter' })}>use template</button>
      <button onClick={onSaved}>saved as template</button>
    </>
  ),
}));
vi.mock('./EmailHistory', () => ({ EmailHistory: () => null }));
vi.mock('@/components/RichTextEditor', () => {
  const Editor = ({ content, onChange }: { content: string; onChange: (v: string) => void }) => <textarea data-testid="editor" value={content} onChange={(e) => onChange(e.target.value)} />;
  return { default: Editor, RichTextEditor: Editor };
});

import i18n from '@/i18n';
import { hasUnsavedForms } from '@/lib/leaveGuard';
import { EmailTab } from './EmailTab';

const show = () => render(<QueryClientProvider client={new QueryClient()}><EmailTab courses={[]} /></QueryClientProvider>);

describe('EmailTab: send later', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    db.rows = []; db.calls = []; db.changed = [{ id: 'm1' }]; db.invoke.mockReset();
  });

  it('stores the mailing with its time and sends nothing now', async () => {
    show();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\./i), { target: { value: 'Hello' } });
    fireEvent.change(screen.getAllByTestId('editor')[0], { target: { value: '<p>Hi</p>' } });
    fireEvent.click(screen.getByLabelText('Send later'));
    const time = screen.getByLabelText('Date and time');
    fireEvent.change(time, { target: { value: '2020-01-01T10:00' } });
    fireEvent.click(screen.getByText('Schedule the mailing'));
    expect(await screen.findByText('Choose a time that has not passed.')).toBeInTheDocument();
    expect(db.calls).toEqual([]);

    fireEvent.change(time, { target: { value: '2099-01-01T10:00' } });
    fireEvent.click(screen.getByText('Schedule the mailing'));
    await waitFor(() => expect(db.calls).toHaveLength(1));
    expect(db.calls[0]).toMatchObject({ op: 'insert', row: { subject: 'Hello', html: '<p>Hi</p>', recipient_type: 'all', course_id: null, send_at: new Date('2099-01-01T10:00').toISOString() } });
    expect(db.invoke).not.toHaveBeenCalled();
  });

  it('has a version for each language of the site, and stores them', async () => {
    show();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\./i), { target: { value: 'Hej' } });
    fireEvent.change(screen.getAllByTestId('editor')[0], { target: { value: '<p>Hej</p>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Español', hidden: true }));
    fireEvent.change(screen.getByLabelText('Subject (Español)'), { target: { value: 'Hola' } });
    fireEvent.change(screen.getAllByTestId('editor')[1], { target: { value: '<p>Hola</p>' } });
    fireEvent.click(screen.getByRole('button', { name: 'English', hidden: true }));
    expect(screen.getByLabelText('Subject (English)')).toHaveValue('');
    fireEvent.click(screen.getByLabelText('Send later'));
    fireEvent.change(screen.getByLabelText('Date and time'), { target: { value: '2099-01-01T10:00' } });
    fireEvent.click(screen.getByText('Schedule the mailing'));
    await waitFor(() => expect(db.calls).toHaveLength(1));
    expect(db.calls[0].row).toMatchObject({ subject: 'Hej', html_en: '', translations: { es: { subject: 'Hola', html: '<p>Hola</p>' } } });
  });

  it('a template is a place to save a new mailing, but not a waiting one that has been changed', async () => {
    db.rows = [{
      id: 'm1', status: 'pending', claimed_at: null, error: null, send_at: '2099-01-01T10:00:00Z', subject: 'Waiting one', html: '<p>x</p>', subject_en: '', html_en: '',
      recipient_type: 'all', course_id: null, campaign_id: null, from_name: 'A', from_email: 'a@x.test', email_type: 'nyheter',
    }];
    show();
    fireEvent.click(screen.getByText('use template'));
    expect(hasUnsavedForms()).toBe(false);
    fireEvent.change(screen.getByDisplayValue('From template'), { target: { value: 'Mine' } });
    expect(hasUnsavedForms()).toBe(true);
    fireEvent.click(screen.getByText('saved as template'));
    expect(hasUnsavedForms()).toBe(false);

    fireEvent.click(await screen.findByLabelText('Change'));
    expect(hasUnsavedForms()).toBe(false);
    fireEvent.click(screen.getByText('use template'));
    expect(screen.getByDisplayValue('From template')).toBeInTheDocument();
    expect(hasUnsavedForms()).toBe(true);
    fireEvent.click(screen.getByText('saved as template'));
    expect(hasUnsavedForms()).toBe(true);
    fireEvent.click(screen.getByText('Save the scheduled mailing'));
    await waitFor(() => expect(hasUnsavedForms()).toBe(false));
  });

  it('changes a waiting mailing in place, and says so when it has already gone out', async () => {
    db.rows = [{
      id: 'm1', status: 'pending', claimed_at: null, error: null, send_at: '2099-01-01T10:00:00Z', subject: 'Waiting one', html: '<p>x</p>', subject_en: '', html_en: '',
      recipient_type: 'all', course_id: null, campaign_id: null, from_name: 'A', from_email: 'a@x.test', email_type: 'nyheter',
    }];
    db.changed = [];
    show();
    fireEvent.click(await screen.findByLabelText('Change'));
    expect(screen.getByDisplayValue('Waiting one')).toBeInTheDocument();
    expect(screen.getByLabelText('Send later')).toBeDisabled();
    fireEvent.click(screen.getByText('Save the scheduled mailing'));
    expect(await screen.findByText('The mailing has already been sent or is being sent.')).toBeInTheDocument();
    expect(db.calls.map((c) => c.op)).toEqual(['update']);
    expect(db.invoke).not.toHaveBeenCalled();
  });
});
