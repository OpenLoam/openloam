import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAdminUrlTab } from './useAdminUrlTab';

const run = (query: string, visible: string[]) => {
  const select = vi.fn();
  const hook = renderHook(
    (p: { query: string; visible: string[] }) =>
      useAdminUrlTab(new URLSearchParams(p.query), (tab) => p.visible.includes(tab), select),
    { initialProps: { query, visible } },
  );
  return { select, rerender: (q: string, v: string[]) => hook.rerender({ query: q, visible: v }) };
};

describe('useAdminUrlTab', () => {
  it('opens Connections once it is visible, and never for someone who cannot see it', () => {
    expect(run('tab=connections', ['connections']).select).toHaveBeenCalledWith('connections');
    expect(run('tab=connections', ['kurser']).select).not.toHaveBeenCalled();
  });

  it('waits for the Fees tab to become visible (its queries load after the first render)', () => {
    const { select, rerender } = run('tab=avgifter&fees=paid', []);
    expect(select).not.toHaveBeenCalled();
    rerender('tab=avgifter&fees=paid', ['avgifter']);
    expect(select).toHaveBeenCalledExactlyOnceWith('avgifter');
  });

  it('does not go back to the tab when the visibility or other parameters change later', () => {
    const { select, rerender } = run('tab=avgifter&fees=paid', ['avgifter']);
    rerender('tab=avgifter', ['avgifter']);
    rerender('tab=avgifter', []);
    rerender('tab=avgifter', ['avgifter']);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('sends an old Stripe return for Settings to Payments', () => {
    const { select, rerender } = run('tab=installningar&stripe=connected', ['installningar', 'betalningar']);
    expect(select).toHaveBeenCalledExactlyOnceWith('betalningar');
    rerender('tab=installningar', ['installningar', 'betalningar']);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('ignores no tab and other tabs', () => {
    expect(run('', ['avgifter']).select).not.toHaveBeenCalled();
    expect(run('tab=blogg', ['blogg']).select).not.toHaveBeenCalled();
  });
});
