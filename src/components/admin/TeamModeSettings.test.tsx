import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

let mockEnabled = true;
let mockInstructors: { id: string; name: string; email: string }[] = [];
const setInstructor = vi.fn(async () => {});

vi.mock('@/hooks/useTeamMode', () => ({
  TEAM_MODE_QUERY_KEY: ['team-mode'],
  useTeamMode: () => ({ teamMode: { v: 1, enabled: mockEnabled }, enabled: mockEnabled, isLoaded: true }),
}));
vi.mock('@/hooks/useInstructors', () => ({
  useInstructors: () => ({ data: { instructors: mockInstructors, links: [] } }),
  useSetInstructor: () => setInstructor,
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ upsert: async () => ({ error: null }) }) },
}));

import { TeamModeSettings } from './TeamModeSettings';

const wrap = () => render(<QueryClientProvider client={new QueryClient()}><TeamModeSettings /></QueryClientProvider>);

describe('TeamModeSettings', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    setInstructor.mockClear();
  });

  it('shows no warning when team mode is on', () => {
    mockEnabled = true;
    mockInstructors = [{ id: 'u1', name: 'A', email: 'a@x' }];
    wrap();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns when team mode is off and instructors remain, and can revoke all roles', async () => {
    mockEnabled = false;
    mockInstructors = [{ id: 'u1', name: 'A', email: 'a@x' }, { id: 'u2', name: 'B', email: 'b@x' }];
    wrap();
    expect(screen.getByRole('alert')).toHaveTextContent('2 utbildare har kvar sin behörighet');
    fireEvent.click(screen.getByText('Ta bort utbildarrollerna också'));
    await waitFor(() => expect(setInstructor).toHaveBeenCalledTimes(2));
    expect(setInstructor).toHaveBeenCalledWith('u1', false);
    expect(setInstructor).toHaveBeenCalledWith('u2', false);
  });

  it('no warning when team mode is off but there are no instructors', () => {
    mockEnabled = false;
    mockInstructors = [];
    wrap();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
