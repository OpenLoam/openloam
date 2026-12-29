import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import type { SentEmailFull } from './sentEmails';

const sent = vi.hoisted(() => ({ email: null as unknown }));

vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order', 'limit']) chain[m] = () => chain;
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(ok);
  return { supabase: { from: () => chain } };
});
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ senderEmail: '', senderName: '', discordBotName: 'bot' }) }));
vi.mock('./EmailAutomations', () => ({ EmailAutomations: () => null }));
vi.mock('./EmailTemplates', () => ({ EmailTemplates: () => null }));
vi.mock('./EmailHistory', () => ({
  EmailHistory: ({ onReuse }: { onReuse: (e: SentEmailFull) => void }) => (
    <button onClick={() => onReuse(sent.email as SentEmailFull)}>reuse</button>
  ),
}));
vi.mock('@/components/RichTextEditor', () => {
  const Editor = ({ content }: { content: string }) => <div data-testid="editor">{content}</div>;
  return { default: Editor, RichTextEditor: Editor };
});

import { EmailTab } from './EmailTab';

const email = (extra: Partial<SentEmailFull>): SentEmailFull => ({
  id: '1', subject: 'Hej', html: '<p>Hej</p>', from_name: null, from_email: null, email_type: 'nyheter',
  recipient_type: 'all', course_id: null, recipient_count: 1, succeeded: 1, failed: 0, sent_at: '2026-12-01', ...extra,
});

function reuse(e: SentEmailFull) {
  sent.email = e;
  fireEvent.click(screen.getByText('reuse'));
  return screen.getAllByTestId('editor').map((n) => n.textContent);
}

describe('EmailTab: Use again', () => {
  it('restores both language versions, and clears the English one for a mail without it', () => {
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    render(<QueryClientProvider client={new QueryClient()}><EmailTab courses={[]} /></QueryClientProvider>);

    expect(reuse(email({ subject_en: 'Hi', html_en: '<p>Hi</p>' }))).toEqual(['<p>Hej</p>', '<p>Hi</p>']);
    expect(screen.getByDisplayValue('Hej')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Hi')).toBeInTheDocument();

    expect(reuse(email({ subject: 'Nytt', html: '<p>Nytt</p>' }))).toEqual(['<p>Nytt</p>', '']);
    expect(screen.queryByDisplayValue('Hi')).toBeNull();
  });
});
