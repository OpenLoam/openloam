import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { AttachmentList } from './AppLesson';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

// AttachmentList used t() without useTranslation and crashed the lesson page.
describe('AttachmentList', () => {
  const files = [{ name: 'arbetsblad.pdf', url: 'https://example.com/a.pdf', size: 2048, mime: 'application/pdf' }];

  it('renders attachments with a translated heading', async () => {
    await i18n.changeLanguage('sv');
    render(<AttachmentList attachments={files} />);
    expect(screen.getByText('Bilagor')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /arbetsblad\.pdf/ })).toHaveAttribute('href', files[0].url);
  });

  it('follows the language', async () => {
    await i18n.changeLanguage('en');
    render(<AttachmentList attachments={files} />);
    expect(screen.getByText('Attachments')).toBeInTheDocument();
    await i18n.changeLanguage('sv');
  });
});
