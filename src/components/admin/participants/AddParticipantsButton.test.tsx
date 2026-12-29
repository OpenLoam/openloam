import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const cohortRows = [{ id: 'ch1', name: 'Vår 2027', start_date: '2027-03-01', self_paced: false }];
const from = vi.fn((_table: string) => ({
  select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: cohortRows }) }) }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => from(t) } }));

import { AddParticipantsButton } from './AddParticipantsButton';

const renderButton = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AddParticipantsButton courseId="c1" courseTitle="Grundkurs" />
  </QueryClientProvider>,
);

describe('AddParticipantsButton', () => {
  beforeEach(async () => { from.mockClear(); await i18n.changeLanguage('sv'); });

  it('fetches cohorts only when opened and opens the add dialog for the course', async () => {
    renderButton();
    expect(from).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till deltagare i Grundkurs' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(from).toHaveBeenCalledWith('cohorts'));
    expect(screen.queryByText(/Kursen har ingen omgång/)).not.toBeInTheDocument();
  });
});
