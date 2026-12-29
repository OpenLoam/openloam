import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, type ButtonProps } from '@/components/ui/button';
import { useCertificateLook } from '@/hooks/useCertificateLook';
import { loadChunk } from '@/lib/chunkLoader';
import type { CertificateData, CertificateLook } from '@/lib/certificates/draw';

/** Makes the PDF in the browser, with the site's theme. */
export function DownloadCertificateButton({ certificate, texts, label, ...props }: {
  certificate: CertificateData;
  /** Unsaved texts, for the preview in admin. */
  texts?: CertificateLook['texts'];
  label?: string;
} & Pick<ButtonProps, 'variant' | 'size' | 'className'>) {
  const { t } = useTranslation('certificate');
  const { look, isLoaded } = useCertificateLook();
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const { downloadCertificate } = await loadChunk(() => import('@/lib/certificates/draw'));
      await downloadCertificate(certificate, texts ? { ...look, texts } : look);
    } catch (e) {
      console.error('certificate', e);
      toast.error(t('downloadFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button type="button" onClick={download} disabled={busy || !isLoaded} {...props}>
      {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileDown className="w-4 h-4 mr-2" />}
      {label ?? t('download')}
    </Button>
  );
}
