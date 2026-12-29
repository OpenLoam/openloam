import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

const store = vi.hoisted(() => ({ deleteDesignProposal: vi.fn(), proposals: [] as unknown[], fail: false }));
vi.mock('./designAiStore', () => ({
  DESIGN_PROPOSALS_QUERY: ['p'],
  fetchDesignProposals: async () => { if (store.fail) throw new Error('x'); return store.proposals; },
  deleteDesignProposal: store.deleteDesignProposal,
}));

import { DesignAiPanel } from './DesignAiPanel';

const onTry = vi.fn();
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <DesignAiPanel current={DEFAULT_TOKENS} onTry={onTry} />
  </QueryClientProvider>,
);

describe('DesignAiPanel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    store.proposals = []; store.fail = false;
  });

  it('trying a proposal only fills in the form', async () => {
    store.proposals = [{ id: 'p1', name: 'Calm', note: '<b>note</b>', changes: { colors: { primary: '#123456' } }, created_at: '2026-12-23T10:00:00Z' }];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try Calm' }));
    expect(onTry).toHaveBeenCalledWith(expect.objectContaining({ colors: expect.objectContaining({ primary: '#123456' }), shape: DEFAULT_TOKENS.shape }));
    expect(screen.getByText('<b>note</b>')).toBeInTheDocument(); // text, not HTML
    expect(store.deleteDesignProposal).not.toHaveBeenCalled();
  });

  it('says where the keys are', async () => {
    show();
    expect(await screen.findByText(/Connections → AI assistants/)).toBeInTheDocument();
  });

  it('says so when the proposals cannot be loaded', async () => {
    store.fail = true;
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  });
});
