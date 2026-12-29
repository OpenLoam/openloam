import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { ChunkMessage } from '@/components/ChunkMessage';
import { useIsMutating } from '@tanstack/react-query';
import { useChunkState, useHasLoadingArea } from '@/hooks/useChunkState';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { abandonFailedChunks, closeChunkMessage } from '@/lib/chunkLoader';
import { forgetTypedInput, watchTypedInput } from '@/lib/unsavedChanges';

/** Fast answers show nothing, so the page does not flicker. */
const SHOW_AFTER_MS = 300;

/**
 * What is going on while a page or part is fetched. When the visitor goes to another page the
 * old one stays until the new one is ready; this shows a thin line at the top and tells screen readers.
 * A failure is shown in the loading area if there is one, otherwise in a box over the page that stayed.
 */
export function ChunkStatus() {
  const { t } = useTranslation('common');
  const { pathname, key } = useLocation();
  const { loading, failure } = useChunkState();
  const hasArea = useHasLoadingArea();
  const [slow, setSlow] = useState(false);
  const [closedSeq, setClosedSeq] = useState(0);

  // Saving something right now, wherever in the app
  useUnsavedChanges(useIsMutating() > 0);

  useEffect(() => watchTypedInput(), []);

  useEffect(() => {
    forgetTypedInput();
  }, [pathname]);

  // Another page was opened, or Back to the page that stayed (which changes nothing here).
  useEffect(() => abandonFailedChunks(), [pathname, key]);
  useEffect(() => {
    window.addEventListener('popstate', abandonFailedChunks);
    return () => window.removeEventListener('popstate', abandonFailedChunks);
  }, []);

  useEffect(() => {
    if (!loading) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  return (
    <>
      <div role="status" className="sr-only">{slow ? t('pageLoad.loadingPage') : ''}</div>
      {slow && !hasArea && (
        <div aria-hidden="true" className="fixed inset-x-0 top-0 z-[90] h-1 animate-pulse bg-accent motion-reduce:animate-none" />
      )}
      {/* Outside the app's root and with its own pointer events: a part can fail while a modal dialog is
          open, and the dialog hides and blocks everything else. A click here must not close the dialog. */}
      {failure && !hasArea && failure.seq !== closedSeq && createPortal(
        <div onPointerDown={(e) => e.stopPropagation()} className="pointer-events-auto fixed inset-x-4 bottom-4 z-[90] mx-auto max-w-md rounded-xl border border-border bg-card p-5 pr-12 text-card-foreground shadow-lg">
          <ChunkMessage failure={failure} />
          <button
            type="button"
            onClick={() => { setClosedSeq(failure.seq); closeChunkMessage(); }}
            aria-label={t('close')}
            className="absolute right-3 top-3 rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
