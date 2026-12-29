import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { CountdownTimer } from './CountdownTimer';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CountdownTimer', () => {
  it('does not restart the interval when re-rendered with the same target', () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const iso = new Date(Date.now() + 3_600_000).toISOString();
    const { rerender } = render(<CountdownTimer targetDate={iso} />);
    const after1 = setIntervalSpy.mock.calls.length;
    rerender(<CountdownTimer targetDate={new Date(iso)} className="x" />);
    rerender(<CountdownTimer targetDate={iso} />);
    expect(setIntervalSpy.mock.calls.length).toBe(after1);
  });

  it('restarts the interval when the target changes', () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const { rerender } = render(<CountdownTimer targetDate={new Date(Date.now() + 3_600_000)} />);
    const after1 = setIntervalSpy.mock.calls.length;
    rerender(<CountdownTimer targetDate={new Date(Date.now() + 7_200_000)} />);
    expect(setIntervalSpy.mock.calls.length).toBeGreaterThan(after1);
  });
});
