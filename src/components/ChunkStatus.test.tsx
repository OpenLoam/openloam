import { Suspense, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import i18n from '@/i18n';
import { ChunkStatus } from './ChunkStatus';
import { PartLoading } from './PageLoading';
import { lazyPage, lazyPart } from '@/lib/lazyPage';
import { abandonFailedChunks, page } from '@/lib/chunkLoader';
import { chromiumImport, site } from '@/test/chromiumImport';

vi.mock('@/components/Navbar', () => ({ Navbar: () => <nav /> }));

type Module = { default: () => JSX.Element };
const Next = () => <h1>Next page</h1>;
const newFile = () => chromiumImport<Module>({ default: Next });
let file = newFile();
let answer: 'down' | 'there' | 'gone';
let dialogFile = newFile();

function app(at = '/', importer: () => Promise<Module> = () => file.importer()) {
  window.history.pushState(null, '', at);
  const Lazy = lazyPage(importer);
  const LazyDialog = lazyPart(() => dialogFile.importer());
  function Start() {
    const [open, setOpen] = useState(false);
    const save = useMutation({ mutationFn: () => new Promise(() => {}) });
    return (
      <>
        <h1>Start</h1><input aria-label="Text" /><Link to="/next">Go</Link><Link to="/other">Other</Link>
        <button onClick={() => { LazyDialog.preload().catch(() => {}); setOpen(true); }}>Edit</button>
        <button onClick={() => save.mutate()}>Save</button>
        {open && <Suspense fallback={null}><LazyDialog /></Suspense>}
      </>
    );
  }
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter>
        <ChunkStatus />
        <Suspense fallback={<PartLoading />}>
          <Routes>
            <Route path="/" element={<Start />} />
            <Route path="/other" element={<><h1>Other page</h1><Link to="/next">Go</Link></>} />
            <Route path="/next" element={<Lazy />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </QueryClientProvider>,
  );
}

const type = () => fireEvent.input(screen.getByLabelText('Text'), { target: { value: 'Hello' } });
const click = (name: string, role = 'link') => fireEvent.click(screen.getByRole(role, { name }));
const closeMessage = async () => {
  await screen.findByRole('alert');
  click('Close', 'button');
  expect(screen.queryByRole('alert')).toBeNull();
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  file = newFile();
  dialogFile = newFile();
  answer = 'gone';
  vi.stubGlobal('fetch', vi.fn(site(() => answer)));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(page, 'reload').mockImplementation(() => {});
});
afterEach(() => { cleanup(); abandonFailedChunks(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('going to a page that is fetched when it is opened', () => {
  it('keeps the old page and the focus, tells screen readers, then shows the new page', async () => {
    let done: (m: Module) => void = () => {};
    app('/', () => new Promise<Module>((r) => { done = r; }));
    const link = screen.getByRole('link', { name: 'Go' });
    link.focus();
    fireEvent.click(link);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading page'));
    expect(screen.getByRole('heading', { name: 'Start' })).toBeInTheDocument();
    expect(link).toHaveFocus();
    await act(async () => done({ default: Next }));
    expect(await screen.findByRole('heading', { name: 'Next page' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
  });

  it('with something typed: no reload, the page stays and the message says to save', async () => {
    file.there = false;
    app();
    type();
    click('Go');
    expect(await screen.findByRole('alert')).toHaveTextContent('Save or copy what you have written');
    expect(screen.getByLabelText('Text')).toHaveValue('Hello');
    expect(page.reload).not.toHaveBeenCalled();
    click('Reload the page', 'button');
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('shows the message again for the same link after it was closed, but not while typing', async () => {
    file.there = false;
    app();
    type();
    click('Go');
    await closeMessage();
    type();
    await act(() => new Promise((r) => { setTimeout(r, 50); }));
    expect(screen.queryByRole('alert')).toBeNull();
    click('Go');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('shows the message again when a button for a missing part is pressed again', async () => {
    dialogFile.there = false;
    app();
    type();
    click('Edit', 'button');
    await closeMessage();
    click('Edit', 'button');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('Back to the page that stayed takes the message away', async () => {
    file.there = false;
    app();
    type();
    click('Go');
    await screen.findByRole('alert');
    expect(window.location.pathname).toBe('/next');
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(window.location.pathname).toBe('/');
    expect(screen.getByLabelText('Text')).toHaveValue('Hello');
    click('Go');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('says that the connection is back instead of pretending to try again', async () => {
    answer = 'down';
    file.there = false;
    app();
    click('Go');
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
    answer = 'there';
    file.there = true;
    const button = screen.getByRole('button', { name: 'Try again' });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The connection is back'));
    expect(screen.getByRole('button', { name: 'Reload the page' })).toHaveFocus();
    expect(screen.getByRole('alert')).not.toHaveTextContent('updated');
    expect(page.reload).not.toHaveBeenCalled();
  });

  it('does not reload while something is being saved', async () => {
    file.there = false;
    app();
    click('Save', 'button');
    await act(async () => {});
    click('Go');
    await screen.findByRole('alert');
    expect(page.reload).not.toHaveBeenCalled();
  });

  it('on a direct visit the message takes the place of the page, once, and goes when another page is opened', async () => {
    answer = 'down';
    file.there = false;
    app('/next');
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    act(() => { window.history.pushState(null, '', '/other'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
