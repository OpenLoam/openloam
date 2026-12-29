import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { allowEmbedProvider, isEmbedAllowed } from '@/lib/embedConsent';
import { useEmbedConsent } from '@/hooks/useEmbedConsent';
import { embedProviderFor, safeHttpUrl } from '@/lib/videoEmbed';
import { cn } from '@/lib/utils';

/**
 * Click-to-load wrapper for an iframe on public pages. `children` is the iframe
 * element; it is only rendered (so nothing is requested from the provider) after the
 * visitor has clicked, or has earlier chosen "always allow" for the provider. Srcs that
 * are not on the embed list, and providers without tracking (Bunny), render directly.
 * `className` positions the surface (e.g. `absolute inset-0` inside a padding-box).
 */
export function EmbedGate({ src, title, className, children }: { src: string | null | undefined; title?: string; className?: string; children: ReactNode }) {
  const { t } = useTranslation('common');
  const { allowed } = useEmbedConsent();
  const [loaded, setLoaded] = useState(false);
  const known = embedProviderFor(src);
  // Hosts outside EMBED_RULES (e.g. a pasted Wistia/Loom link) are third parties too: generic surface, host name as label.
  let host: string | null = null;
  if (!known) {
    try { host = new URL(safeHttpUrl(src) ?? '').hostname; } catch { host = null; }
  }
  const provider = known ?? (host ? { id: `host:${host}`, label: host, needsConsent: true } : null);

  if (!provider) return <>{children}</>;
  // `loaded` is the one-time "Load content" click; "always allow" relies on `allowed` alone,
  // so withdrawing the saved choice shows the placeholder again straight away.
  if (!provider.needsConsent || loaded || (known && allowed(provider.id))) return <>{children}</>;

  const vars = { provider: provider.label, title: title || provider.label };
  return (
    <div
      role="group"
      aria-label={t('embedGate.title', vars)}
      className={cn('flex h-full w-full min-h-[200px] flex-col items-center justify-center gap-3 bg-muted p-4 text-center text-sm text-foreground', className)}
    >
      <p className="font-medium">{t('embedGate.title', vars)}</p>
      <p className="max-w-md text-muted-foreground">{t('embedGate.text', vars)}</p>
      <Button type="button" size="sm" onClick={() => setLoaded(true)} aria-label={t('embedGate.openAria', vars)}>
        {t('embedGate.load')}
      </Button>
      {known && (
        <button
          type="button"
          className="underline hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={() => {
            allowEmbedProvider(provider.id);
            // The choice could not be saved (storage blocked): load this embed anyway, like "Load content".
            if (!isEmbedAllowed(provider.id)) setLoaded(true);
          }}
        >
          {t('embedGate.always', vars)}
        </button>
      )}
    </div>
  );
}
