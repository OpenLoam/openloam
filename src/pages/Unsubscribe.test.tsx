import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import Unsubscribe from './Unsubscribe';

vi.mock('@/components/Navbar', () => ({ Navbar: () => null, default: () => null }));
vi.mock('@/components/PageTitle', () => ({ PageTitle: () => null }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));

const OLD_TEXT = 'Token hittades inte. Länken kan vara felaktig eller ha löpt ut.';
const show = (body: unknown) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 404 })));
  render(<MemoryRouter initialEntries={['/avregistrering?token=t&category=nyheter']}><Unsubscribe /></MemoryRouter>);
};

describe('the unsubscribe page shows the function\'s error', () => {
  beforeEach(async () => { await i18n.changeLanguage('en'); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('translated when the function sends a code', async () => {
    show({ error: OLD_TEXT, code: 'token_not_found' });
    expect(await screen.findByText('The link is wrong or no longer valid.')).toBeInTheDocument();
    expect(screen.queryByText(OLD_TEXT)).toBeNull();
  });

  it('as it is when the function is older than the page', async () => {
    show({ error: OLD_TEXT });
    expect(await screen.findByText(OLD_TEXT)).toBeInTheDocument();
  });
});
