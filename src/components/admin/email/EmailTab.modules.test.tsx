import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';

const state = vi.hoisted(() => ({ off: [] as string[] }));

vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order', 'limit']) chain[m] = () => chain;
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(ok);
  return { supabase: { from: () => chain } };
});
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: (id: string) => !state.off.includes(id) }) }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ senderEmail: '', senderName: '', discordBotName: 'bot' }) }));
vi.mock('./EmailAutomations', () => ({ EmailAutomations: () => <p>automations</p> }));
vi.mock('./EmailTemplates', () => ({ EmailTemplates: () => <p>templates</p> }));
vi.mock('./EmailHistory', () => ({ EmailHistory: ({ onReuse }: { onReuse?: unknown }) => <p>{onReuse ? 'history with reuse' : 'history only'}</p> }));
vi.mock('@/components/RichTextEditor', () => ({ default: () => null, RichTextEditor: () => null }));

import { EmailTab } from './EmailTab';

const show = (...off: string[]) => {
  state.off = off;
  return render(<QueryClientProvider client={new QueryClient()}><EmailTab courses={[]} /></QueryClientProvider>);
};

describe('EmailTab: the two modules', () => {
  it('shows everything when both are on', () => {
    show();
    for (const x of ['automations', 'templates', 'history with reuse']) expect(screen.getByText(x)).toBeInTheDocument();
  });

  it('hides the automations when their module is off', () => {
    show('automations');
    expect(screen.queryByText('automations')).toBeNull();
    expect(screen.getByText('templates')).toBeInTheDocument();
  });

  it('keeps the automations in sight when manual mailings are off, without the form', () => {
    show('newsletter');
    expect(screen.getByText('automations')).toBeInTheDocument();
    expect(screen.getByText('history only')).toBeInTheDocument();
    expect(screen.queryByText('templates')).toBeNull();
  });
});
