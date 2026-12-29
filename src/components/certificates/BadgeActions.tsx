import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Copy, ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { badgesAvailable, badgeUrl, downloadBadge, linkedInUrl, type BadgeCertificate } from '@/lib/certificates/badge';
import { publicSiteUrl } from '@/lib/publicSiteUrl';

/**
 * The certificate as a digital badge. Nothing when badges are not switched on. `own`: the participant's
 * own certificate, with a link to LinkedIn; otherwise the public check, with the address for a validator.
 */
export function BadgeActions({ certificate, own = false }: { certificate: BadgeCertificate; own?: boolean }) {
  const { t } = useTranslation('certificate');
  const { language } = useLanguage();
  const { siteName, siteUrl: configured, isLoaded } = useSiteSettings();
  const [busy, setBusy] = useState(false);
  const { data: available } = useQuery({
    queryKey: ['open-badges-available'], queryFn: badgesAvailable, staleTime: Infinity, retry: false,
  });
  if (!available || !isLoaded) return null;
  const siteUrl = publicSiteUrl(configured);

  const download = async () => {
    setBusy(true);
    try {
      await downloadBadge(certificate);
    } catch (e) {
      console.error('badge', e);
      toast.error(t('badgeFailed'));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(badgeUrl(siteUrl, certificate.id));
      toast.success(t('badgeCopied'));
    } catch {
      toast.error(t('badgeCopyFailed'));
    }
  };

  const downloadButton = (
    <Button type="button" size="sm" variant="outline" onClick={download} disabled={busy}>
      {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-2" />}
      {t('badgeDownload')}
    </Button>
  );
  if (own) {
    return (
      <>
        {downloadButton}
        <a href={linkedInUrl(certificate, { siteUrl, siteName }, language)} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm underline underline-offset-2">
          {t('badgeLinkedIn')}
          <ExternalLink className="w-3.5 h-3.5" aria-hidden />
          <span className="sr-only">({t('badgeNewTab')})</span>
        </a>
      </>
    );
  }
  return (
    <div className="mt-6 pt-6 border-t border-border space-y-3">
      <p className="text-sm text-muted-foreground">{t('badgeInfo')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {downloadButton}
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          <Copy className="w-4 h-4 mr-2" />
          {t('badgeCopy')}
        </Button>
      </div>
    </div>
  );
}
