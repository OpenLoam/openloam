import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({ isAdmin: true, isInstructor: false, teamMode: false, pages: [] as object[], rpc: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => state }));
vi.mock('@/hooks/useTeamMode', () => ({ useTeamMode: () => ({ enabled: state.teamMode }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: async (name: string) => { state.rpc(name); return { data: state.pages, error: null }; } } }));

import { useInstructorPagesTabVisible } from './useInstructorPagesTabVisible';

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
const visible = () => renderHook(() => useInstructorPagesTabVisible(), { wrapper }).result;

describe('the admin tab Instructor pages', () => {
  beforeEach(() => { vi.clearAllMocks(); Object.assign(state, { isInstructor: false, teamMode: false, pages: [] }); });

  it('shows for an admin outside team mode while any page is shown, so that it can be taken down', async () => {
    state.pages = [{ slug: 'ina' }];
    const result = visible();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('is hidden for an admin outside team mode when no page is shown', async () => {
    const result = visible();
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    expect(result.current).toBe(false);
  });

  it('shows for instructors and in team mode without asking the database', () => {
    state.isInstructor = true;
    expect(visible().current).toBe(true);
    Object.assign(state, { isInstructor: false, teamMode: true });
    expect(visible().current).toBe(true);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('is what Admin uses', () => {
    expect(readFileSync('src/pages/Admin.tsx', 'utf8')).toContain("(tab !== 'utbildarsida' || showInstructorPagesTab)");
  });
});
