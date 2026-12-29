import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

let mockIsAdmin = true;
let mockStatus: 'pending' | 'skipped' | 'completed' = 'pending';
let mockCourseCount = 0;
let mockSettings: Record<string, string> = { site_name: 'Min sajt' };
let mockCoursesEnabled = true;
const onGoToTab = vi.fn();
const upsert = vi.fn(async () => ({ error: null }));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: mockIsAdmin }) }));
vi.mock('@/hooks/useSetupGuide', () => ({
  useSetupGuide: () => ({ guide: { v: 1, status: mockStatus }, isLoaded: true }),
}));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: {}, isLoaded: true }) }));
vi.mock('@/hooks/useCourseCount', () => ({ useCourseCount: () => ({ data: mockCourseCount }) }));
vi.mock('@/hooks/useAdminSettings', () => ({ useAdminSettings: () => ({ data: mockSettings }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => mockCoursesEnabled }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: async () => ({ data: [{ key: 'site_name', value: 'Min sajt' }], error: null }),
      upsert,
    }),
  },
}));
vi.mock('./setup/SetupSteps', () => ({
  SiteStep: () => <div>sajt-steg</div>,
  AppearanceStep: () => <div>utseende-steg</div>,
  ModulesStep: () => <div>moduler-steg</div>,
  CourseStep: ({ onGoTo }: { onGoTo: (t: 'kurser') => void }) => <button onClick={() => onGoTo('kurser')}>till-kurser</button>,
  PaymentsStep: () => <div>betalnings-steg</div>,
}));

import { SetupGuideLauncher } from './SetupGuide';

const wrap = () => render(
  <QueryClientProvider client={new QueryClient()}><SetupGuideLauncher onGoToTab={onGoToTab} /></QueryClientProvider>,
);

describe('SetupGuideLauncher', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    mockIsAdmin = true;
    mockStatus = 'pending';
    upsert.mockClear();
    onGoToTab.mockClear();
    mockCourseCount = 0;
    mockSettings = { site_name: 'Min sajt' };
    mockCoursesEnabled = true;
    sessionStorage.clear();
  });

  it('opens by itself for admin when the guide is pending', async () => {
    wrap();
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(await screen.findByText('sajt-steg')).toBeTruthy();
  });

  it('does not open by itself on an existing site (course exists), but can be opened with the button', async () => {
    mockCourseCount = 3;
    wrap();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Öppna startguiden' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('does not open by itself when the design is already saved', async () => {
    mockSettings = { design_tokens: '{}' };
    wrap();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Gå till …" closes, navigates and snoozes the guide for the session', async () => {
    const { unmount } = wrap();
    await screen.findByRole('dialog');
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Nästa' }));
    fireEvent.click(await screen.findByRole('button', { name: 'till-kurser' }));
    expect(onGoToTab).toHaveBeenCalledWith('kurser');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    unmount();
    wrap();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves focus to the step heading on step change and has no aria-live around the content', async () => {
    wrap();
    await screen.findByRole('dialog');
    expect(document.querySelector('[aria-live]')).toBeNull();
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: 'Nästa' }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H3'));
  });

  it('does not open after skipping, but can be opened with the button', async () => {
    mockStatus = 'skipped';
    wrap();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Öppna startguiden' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('shows nothing for instructors', () => {
    mockIsAdmin = false;
    wrap();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Hoppa över guiden" saves status skipped and closes', async () => {
    wrap();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Hoppa över guiden' }));
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    const arg = (upsert.mock.calls[0] as unknown[])[0] as { key: string; value: string };
    expect(arg.key).toBe('setup_guide');
    expect(JSON.parse(arg.value)).toEqual({ v: 1, status: 'skipped' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('"Fortsätt senare" saves nothing and hides the guide for the rest of the session', async () => {
    const { unmount } = wrap();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Fortsätt senare' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(upsert).not.toHaveBeenCalled();
    unmount();
    wrap();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('step navigation marks the current step and Nästa moves on; the last step completes', async () => {
    wrap();
    await screen.findByText('sajt-steg');
    const nav = screen.getByRole('navigation', { name: 'Steg i startguiden' });
    expect(nav.querySelector('[aria-current="step"]')?.textContent).toContain('Namn och kontakt');
    fireEvent.click(screen.getByRole('button', { name: 'Nästa' }));
    expect(await screen.findByText('utseende-steg')).toBeTruthy();
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Nästa' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Slutför' }));
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    const arg = (upsert.mock.calls[0] as unknown[])[0] as { value: string };
    expect(JSON.parse(arg.value).status).toBe('completed');
  });
});
