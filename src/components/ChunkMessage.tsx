import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { page, retryChunks, type ChunkFailure } from '@/lib/chunkLoader';

/** Says why a part of the site is missing and what to do about it. */
export function ChunkMessage({ failure: { kind, unsaved } }: { failure: ChunkFailure }) {
  const { t } = useTranslation('common');
  const offline = kind === 'offline';
  return (
    <div role="alert" className="space-y-2">
      <p className="font-semibold">{t(`pageLoad.${kind}Title`)}</p>
      <p className="text-sm text-muted-foreground">{t(`pageLoad.${kind}${unsaved && !offline ? 'Unsaved' : ''}Text`)}</p>
      <Button type="button" size="sm" onClick={() => (offline ? retryChunks() : page.reload())}>
        {t(offline ? 'pageLoad.retry' : 'pageLoad.reload')}
      </Button>
    </div>
  );
}
