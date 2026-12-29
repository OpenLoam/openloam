import { useCallback, useEffect, useState } from 'react';
import { EMBED_CONSENT_EVENT, getEmbedConsent, isEmbedAllowed, type EmbedConsent } from '@/lib/embedConsent';

/** Current embed choices; updates when they are saved or withdrawn. */
export function useEmbedConsent(): { consent: EmbedConsent; allowed: (providerId: string) => boolean } {
  const [consent, setConsent] = useState<EmbedConsent>(() => getEmbedConsent());
  useEffect(() => {
    const update = () => setConsent(getEmbedConsent());
    window.addEventListener(EMBED_CONSENT_EVENT, update);
    return () => window.removeEventListener(EMBED_CONSENT_EVENT, update);
  }, []);
  const allowed = useCallback((id: string) => isEmbedAllowed(id, consent), [consent]);
  return { consent, allowed };
}
