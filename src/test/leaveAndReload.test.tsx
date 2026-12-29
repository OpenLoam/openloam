import { Suspense, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import '@/i18n';
import { ChunkStatus } from '@/components/ChunkStatus';
import { LeaveGuard } from '@/components/LeaveGuard';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { abandonFailedChunks, loadChunk, page } from '@/lib/chunkLoader';
import { lazyPage } from '@/lib/lazyPage';
import { forgetTypedInput } from '@/lib/unsavedChanges';
import { chromiumImport, site } from './chromiumImport';

/** The question before leaving and the reload after a deploy together. */
const gone = () => { const file = chromiumImport({ default: () => <p>new page</p> }); file.there = false; return file.importer; };

function Form() {
  const [text, setText] = useState('');
  useUnsavedForm({ text });
  return <><input aria-label="text" value={text} onChange={(e) => setText(e.target.value)} /><Link to="/new">go</Link></>;
}

const reload = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  reload.mockClear();
  page.reload = reload;
  vi.stubGlobal('fetch', site(() => 'gone'));
  window.history.replaceState(null, '', '/form');
  const New = lazyPage(gone());
  render(
    <QueryClientProvider client={new QueryClient()}><BrowserRouter><LeaveGuard>
      <ChunkStatus />
      <Suspense fallback={null}><Routes><Route path="/form" element={<Form />} /><Route path="/new" element={<New />} /></Routes></Suspense>
    </LeaveGuard></BrowserRouter></QueryClientProvider>,
  );
});
afterEach(() => { abandonFailedChunks(); cleanup(); forgetTypedInput(); vi.unstubAllGlobals(); });

const question = () => screen.queryByRole('alertdialog');
const type = () => fireEvent.input(screen.getByLabelText('text'), { target: { value: 'x' } });
const message = 'This part of the site could not be loaded';

describe('the site was updated while the page was open', () => {
  it('nothing unsaved: reloads by itself, without a question', async () => {
    fireEvent.click(screen.getByText('go'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(question()).toBeNull();
  });

  it('unsaved: one question, and after "Discard changes" the reload', async () => {
    type();
    fireEvent.click(screen.getByText('go'));
    expect(question()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(question()).toBeNull();
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });

  it('unsaved, and a part of the same page is gone: the message, no reload and no question', async () => {
    type();
    act(() => { loadChunk(gone()).catch(() => {}); });
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(question()).toBeNull();
    expect(screen.getByLabelText('text')).toHaveValue('x');
  });
});
