import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import CoursePage from '@/pages/CoursePage';
import ServicePage from '@/pages/ServicePage';

/** What is chosen in a purchase is said to a screen reader and shown without colour. */
const COURSE = {
  id: 'c', slug: 'c', title: 'Course C', description: 'About', language: 'en', is_published: true, is_free: false,
  price_cents: 100000, coaching_price_cents: 200000, price_company_cents: null, currency: 'SEK',
};
const cohort = (id: string, name: string) => ({ id, name, start_date: '2099-01-01', self_paced: false, max_participants: null });
const SERVICE = {
  id: 's', slug: 's', title: 'Service S', price_cents: 100000, price_company_cents: 80000, currency: 'SEK',
  has_company_calendar: false, allow_multiple_purchases: false,
};
const TABLES: Record<string, unknown> = {
  courses: COURSE, services: SERVICE, cohorts: [cohort('a', 'Spring'), cohort('b', 'Autumn')],
};
const BAD_COUPON = { valid: false, discount_cents: 0, final_price_cents: 0, error_message: 'No such code' };
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (name: string) => Promise.resolve({ data: name === 'validate_coupon' ? [BAD_COUPON] : [], error: null }),
    from: (table: string) => {
      const row = TABLES[table];
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'not', 'order', 'limit']) chain[m] = () => chain;
      chain.single = chain.maybeSingle = () => Promise.resolve({ data: Array.isArray(row) ? null : row ?? null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: row ?? [], error: null }).then(ok);
      return chain;
    },
  },
}));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u' }, canManageCourses: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ paymentsAllowed: true, isEnabled: () => true, isPathEnabled: () => true, isLoaded: true }) }));

const show = (page: JSX.Element, path: string) => render(
  <HelmetProvider>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/:slug" element={page} /></Routes></MemoryRouter>
    </QueryClientProvider>
  </HelmetProvider>,
);

/** One is pressed, and it is the only one with a visible check mark. */
function expectChosen(group: HTMLElement, name: RegExp) {
  for (const button of within(group).getAllByRole('button')) {
    const chosen = name.test(button.textContent ?? '');
    expect(button).toHaveAttribute('aria-pressed', String(chosen));
    expect(button.querySelectorAll('.lucide-check:not(.invisible)')).toHaveLength(chosen ? 1 : 0);
  }
}

beforeEach(async () => { await i18n.changeLanguage('en'); });
afterEach(cleanup);

it.each([[<CoursePage />, '/c'], [<ServicePage />, '/s']])('the reason a coupon is refused is in the page language (%#)', async (page, path) => {
  Object.assign(BAD_COUPON, { error_message: 'Kupongkoden kräver ett minimiköp på 3000 kr.', error_code: 'coupon_min_amount', min_amount_cents: 300000 });
  try {
    show(page, `${path}?code=MIN`);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The coupon code requires a purchase of at least');
    expect(alert).toHaveTextContent(/≈ [\d.]+ EUR/);
  } finally {
    Object.assign(BAD_COUPON, { error_message: 'No such code', error_code: undefined, min_amount_cents: undefined });
  }
});

describe('course page', () => {
  it('product and cohort', async () => {
    show(<CoursePage />, '/c');
    const product = await screen.findByRole('group', { name: i18n.t('kurssida:choosePurchaseType') });
    const withCoaching = new RegExp(i18n.t('kurssida:withCoaching'));
    expectChosen(product, new RegExp(i18n.t('kurssida:courseOnly')));
    fireEvent.click(within(product).getByRole('button', { name: withCoaching }));
    expectChosen(product, withCoaching);

    const cohorts = screen.getByRole('group', { name: i18n.t('kurssida:selectCohort') });
    expectChosen(cohorts, /nothing yet/);
    fireEvent.click(within(cohorts).getByRole('button', { name: /Autumn/ }));
    expectChosen(cohorts, /Autumn/);
  });

  it('a coupon that is refused is read out and takes the focus, but not when the code came with the address', async () => {
    show(<CoursePage />, '/c?code=OLD');
    expect(await screen.findByRole('alert')).toHaveTextContent('No such code');
    const field = screen.getByPlaceholderText(i18n.t('kurssida:couponPlaceholder'));
    expect(field).toHaveAccessibleDescription('No such code');
    expect(field).not.toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('kurssida:applyCoupon') }));
    await waitFor(() => expect(field).toHaveFocus());
  });
});

it('service page: private or company', async () => {
  show(<ServicePage />, '/s');
  const group = await screen.findByRole('group', { name: 'Buying as' });
  expectChosen(group, /^Private$/);
  fireEvent.click(within(group).getAllByRole('button')[1]);
  expectChosen(group, /^(?!Private$)/);
});
