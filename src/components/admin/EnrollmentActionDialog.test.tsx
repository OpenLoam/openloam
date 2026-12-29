import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import i18n from '@/i18n';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { EnrollmentActionDialog, type EnrollmentTarget } from './EnrollmentActionDialog';

const base: EnrollmentTarget = { userId: 'u1', courseId: 'c1', name: 'Anna', email: 'anna@x.test', status: 'free', action: 'remove' };
const show = (target: EnrollmentTarget | null, onConfirm = vi.fn(), isAdmin = true) =>
  render(<EnrollmentActionDialog isAdmin={isAdmin} target={target} pending={false} error={null} onConfirm={onConfirm} onClose={vi.fn()} />);

describe('EnrollmentActionDialog', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); });

  it('warns about missing refund when a paid enrollment is removed', () => {
    show({ ...base, status: 'paid' });
    expect(screen.getByTestId('refund-warning')).toHaveTextContent(/ingen återbetalning/i);
    expect(screen.getByTestId('refund-warning')).toHaveTextContent(/Betalningar/);
  });

  it('refers instructors to admin instead of the Betalningar tab', () => {
    show({ ...base, status: 'paid' }, vi.fn(), false);
    expect(screen.getByTestId('refund-warning')).toHaveTextContent(/Kontakta admin/);
    expect(screen.getByTestId('refund-warning')).not.toHaveTextContent(/Betalningar/);
  });

  it('shows no refund warning for a free enrollment', () => {
    show(base);
    expect(screen.queryByTestId('refund-warning')).toBeNull();
  });

  it('shows no warning on restore, and the restore button confirms', () => {
    const onConfirm = vi.fn();
    show({ ...base, status: 'removed', action: 'restore' }, onConfirm);
    expect(screen.queryByTestId('refund-warning')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Återställ' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('is bilingual', async () => {
    await i18n.changeLanguage('en');
    show({ ...base, status: 'paid' });
    expect(screen.getByTestId('refund-warning')).toHaveTextContent(/does not refund/i);
  });
});
