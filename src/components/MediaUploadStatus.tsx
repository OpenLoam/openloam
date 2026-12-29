import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { imageUploadErrorKey } from '@/lib/prepareImage';
import type { FailedUpload, UploadState } from '@/lib/uploadQueue';

const errorText = (error: unknown): string => {
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message);
  return String(error);
};

/** Progress and result of the media library's uploads, with the failed files and "Try again". */
export function MediaUploadStatus({ state, onRetry, onDismiss }: {
  state: UploadState;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('admin');
  const { running, total, uploaded, failed } = state;
  const done = uploaded + failed.length;

  const reason = ({ file, stage, error }: FailedUpload) => stage === 'prepare'
    ? t(imageUploadErrorKey(error, file), { name: file.name })
    : t('media.uploadFailed', { name: file.name, msg: errorText(error) });

  let message = '';
  if (running) message = t('media.progress', { done, total });
  else if (failed.length > 0) message = t('media.resultFailed', { uploaded, total, failed: failed.length });
  else if (total > 0) message = t('media.resultOk', { count: uploaded });

  return (
    <div className={total > 0 ? 'mt-3 space-y-2' : undefined}>
      {/* Always in the page: screen readers only announce changes in a region that already exists */}
      <p role="status" className="text-sm text-muted-foreground">{message}</p>
      {running && <Progress value={(done / total) * 100} className="h-2" aria-label={t('media.progressLabel')} />}
      {!running && failed.length > 0 && (
        <div className="rounded-lg border border-destructive/50 p-3 text-sm">
          <ul className="max-h-48 space-y-2 overflow-y-auto" aria-label={t('media.failedList')}>
            {failed.map((item) => (
              <li key={item.id} className="whitespace-pre-line break-words">{reason(item)}</li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={onRetry}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {t('media.retry', { count: failed.length })}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismiss}>{t('media.dismiss')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
