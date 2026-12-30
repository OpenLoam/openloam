import i18n from '@/i18n';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import '@/i18n';

const db = vi.hoisted(() => ({ error: null as { message: string } | null, saved: [] as string[][] }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/integrations/supabase/client', () => {
  const rows = [
    { key: 'site_name', value: 'My site ' },
    { key: 'design_tokens', value: JSON.stringify({ v: 1, colors: { primary: '#123456' } }) },
  ];
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'in', 'is', 'order', 'limit']) chain[m] = () => chain;
    chain.maybeSingle = chain.single = async () => ({ data: null, error: null });
    chain.upsert = async (r: { key: string } | { key: string }[]) => {
      db.saved.push([r].flat().map((x) => x.key));
      return { data: null, error: db.error };
    };
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === 'admin_settings' ? rows : [], count: 0, error: null }).then(ok);
    return chain;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }), functions: { invoke: async () => ({ data: null, error: null }) } } };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: true, user: { id: 'u' } }) }));

import { LeaveGuard } from '@/components/LeaveGuard';
import { hasUnsavedForms } from '@/lib/leaveGuard';
import { DesignSettings } from './DesignSettings';
import { SettingsTab } from './SettingsTab';

const show = (tab: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <BrowserRouter>
      <LeaveGuard>
        <Link to="/other">leave</Link>
        <Routes><Route path="/admin" element={tab} /><Route path="*" element={<p>other page</p>} /></Routes>
      </LeaveGuard>
    </BrowserRouter>
  </QueryClientProvider>,
);
const question = () => screen.queryByText('Unsaved changes', { selector: '[role="alertdialog"] *' });
const answer = (name: string) => fireEvent.click(screen.getByText(name));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
beforeEach(() => { db.error = null; db.saved = []; window.history.replaceState(null, '', '/admin'); });

it('Settings: asks about a changed card, not after a save or when it is typed back', async () => {
  show(<SettingsTab onGoToDesign={() => {}} />);
  const name = await screen.findByDisplayValue('My site');
  // The card counts as changed until its fields have been filled in, just after the text is on screen.
  await waitFor(() => expect(hasUnsavedForms()).toBe(false));
  fireEvent.change(name, { target: { value: 'New' } });
  fireEvent.click(screen.getByText('leave'));
  expect(question()).not.toBeNull();
  answer('Keep editing');
  expect(name).toHaveValue('New');
  fireEvent.change(name, { target: { value: 'My site' } });
  expect(hasUnsavedForms()).toBe(false);

  fireEvent.change(name, { target: { value: 'New' } });
  db.error = { message: 'no' };
  const save = screen.getByText('Save site and company');
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  expect(hasUnsavedForms()).toBe(true);
  fireEvent.click(screen.getByText('leave'));
  answer('Discard changes');
  expect(screen.getByText('other page')).toBeInTheDocument();
});

it('Design: the menu asks before the theme tab takes it away, the theme is kept and a failed save stays unsaved', async () => {
  show(<DesignSettings />);
  // By text: looking up roles takes long in a tab this big.
  const tab = (name: string) => screen.getAllByText(name).find((e) => e.getAttribute('role') === 'tab')!;
  const choose = (name: string) => fireEvent.mouseDown(tab(name), { button: 0 });
  const surface = () => document.querySelector<HTMLInputElement>('input[type="color"]')!;
  await waitFor(() => expect(surface()).toHaveValue('#123456'));
  fireEvent.change(surface(), { target: { value: '#ff0000' } });
  expect(hasUnsavedForms()).toBe(true);

  choose('Menu');
  expect(question()).toBeNull(); // the theme form is kept
  fireEvent.click(await screen.findByText('Add item'));
  choose('Theme');
  expect(question()).not.toBeNull();
  answer('Keep editing');
  expect(tab('Menu')).toHaveAttribute('aria-selected', 'true');
  choose('Theme');
  answer('Discard changes');
  expect(surface()).toHaveValue('#ff0000');

  db.error = { message: 'no' };
  const save = screen.getByText('Save design');
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  expect(hasUnsavedForms()).toBe(true);
});

it('Design: the images and the theme are saved apart, and the menu sub-tab keeps an unsaved image', async () => {
  show(<DesignSettings />);
  const tab = (name: string) => screen.getAllByText(name).find((e) => e.getAttribute('role') === 'tab')!;
  const surface = () => document.querySelector<HTMLInputElement>('input[type="color"]')!;
  const logo = () => screen.getByLabelText('Logo');
  await waitFor(() => expect(surface()).toHaveValue('#123456'));
  await waitFor(() => expect(logo()).toBeEnabled());
  fireEvent.change(surface(), { target: { value: '#ff0000' } });
  fireEvent.change(logo(), { target: { value: 'https://example.com/logo.png' } });
  fireEvent.mouseDown(tab('Menu'), { button: 0 });
  expect(question()).toBeNull();
  await screen.findByText('Add item');
  fireEvent.mouseDown(tab('Theme'), { button: 0 });
  expect(logo()).toHaveValue('https://example.com/logo.png');

  fireEvent.click(screen.getByText('Save logo and images'));
  await waitFor(() => expect(db.saved).toEqual([['logo_url']]));
  expect(surface()).toHaveValue('#ff0000');
  expect(hasUnsavedForms()).toBe(true); // the theme

  fireEvent.click(screen.getByText('Save design'));
  await waitFor(() => expect(db.saved).toHaveLength(2));
  expect(db.saved[1]).not.toContain('logo_url');
});

it('Design: an unsaved contact button asks before the menu sub-tab is left', async () => {
  show(<DesignSettings />);
  const tab = (name: string) => screen.getAllByText(name).find((e) => e.getAttribute('role') === 'tab')!;
  fireEvent.mouseDown(tab('Menu'), { button: 0 });
  fireEvent.change(await screen.findByLabelText('Link'), { target: { value: '/about' } });
  fireEvent.mouseDown(tab('Theme'), { button: 0 });
  expect(question()).not.toBeNull();
});

it('Design: the motion is chosen and played in the preview, and a full reset takes it away', async () => {
  show(<DesignSettings />);
  const played = () => document.querySelector('[data-motion]')?.getAttribute('data-motion');
  fireEvent.click(await screen.findByText('Lively'));
  expect(played()).toBe('lively');
  expect(screen.getByText('Play it in the preview')).toBeInTheDocument();
  fireEvent.click(screen.getByText(i18n.t('design.reset', { ns: 'admin' })));
  expect(played()).toBeUndefined();
  expect(screen.queryByText('Play it in the preview')).toBeNull();
});
