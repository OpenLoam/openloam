import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useRegisterTuckedHero, useTuckedHeroPresent } from './useTuckedHero';

function Hero({ tuck }: { tuck: boolean }) {
  useRegisterTuckedHero(tuck);
  return null;
}
function Header() {
  return <span data-testid="state">{useTuckedHeroPresent() ? 'over-hero' : 'solid'}</span>;
}

// The transparent header must stay solid on pages without a hero tucked under it (admin, profile).
describe('useTuckedHero', () => {
  it('is false without a tucked hero and follows mount and unmount', () => {
    const { rerender, unmount } = render(<><Header /><Hero tuck={false} /></>);
    expect(screen.getByTestId('state').textContent).toBe('solid');
    rerender(<><Header /><Hero tuck /></>);
    expect(screen.getByTestId('state').textContent).toBe('over-hero');
    rerender(<><Header /></>);
    expect(screen.getByTestId('state').textContent).toBe('solid');
    unmount();
  });

  it('counts several heroes', () => {
    const { rerender, unmount } = render(<><Header /><Hero tuck /><Hero tuck /></>);
    rerender(<><Header /><Hero tuck /></>);
    expect(screen.getByTestId('state').textContent).toBe('over-hero');
    rerender(<><Header /></>);
    expect(screen.getByTestId('state').textContent).toBe('solid');
    unmount();
  });
});
