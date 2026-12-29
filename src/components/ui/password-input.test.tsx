import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import i18n from '@/i18n';
import { PasswordInput } from './password-input';

describe('PasswordInput', () => {
  it('toggles between hidden and visible and updates aria', async () => {
    await i18n.changeLanguage('sv');
    render(<PasswordInput placeholder="pw" autoComplete="new-password" />);
    const input = screen.getByPlaceholderText('pw');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'new-password');
    const btn = screen.getByRole('button', { name: 'Visa lösenord' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(btn);
    expect(input).toHaveAttribute('type', 'text');
    const hide = screen.getByRole('button', { name: 'Dölj lösenord' });
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(hide);
    expect(input).toHaveAttribute('type', 'password');
  });

  it('uses English labels', async () => {
    await i18n.changeLanguage('en');
    render(<PasswordInput />);
    expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
    await i18n.changeLanguage('sv');
  });

  it('does not submit the form when the button is clicked and forwards ref', async () => {
    await i18n.changeLanguage('sv');
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const ref = { current: null as HTMLInputElement | null };
    render(
      <form onSubmit={onSubmit}>
        <PasswordInput ref={ref} />
      </form>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Visa lösenord' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(ref.current).toBeInstanceOf(HTMLInputElement);
  });
});
