import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

let mockValue: string | null = null;
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = () => Promise.resolve({ data: mockValue === null ? null : { value: mockValue }, error: null });
      return chain;
    },
  },
}));

import { useModules } from './useModules';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useModules', () => {
  beforeEach(() => { mockValue = null; });

  it('paymentsAllowed is true by default', async () => {
    const { result } = renderHook(() => useModules(), { wrapper });
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.paymentsAllowed).toBe(true);
  });

  it('paymentsAllowed is false when the payments module is off', async () => {
    mockValue = JSON.stringify({ v: 1, enabled: { payments: false } });
    const { result } = renderHook(() => useModules(), { wrapper });
    await waitFor(() => expect(result.current.paymentsAllowed).toBe(false));
  });

  it('isPathEnabled ignores query and hash', async () => {
    mockValue = JSON.stringify({ v: 1, enabled: { blog: false } });
    const { result } = renderHook(() => useModules(), { wrapper });
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.isPathEnabled('/blogg/x?y=1#z')).toBe(false);
    expect(result.current.isPathEnabled('/kurser?kupong=A')).toBe(true);
  });
});
