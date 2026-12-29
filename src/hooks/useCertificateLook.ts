import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { CERTIFICATE_TEXT_KEY, parseCertificateTexts } from '@/lib/certificates/text';
import { publicSiteUrl } from '@/lib/publicSiteUrl';
import type { CertificateLook } from '@/lib/certificates/draw';

export const CERTIFICATE_TEXT_QUERY_KEY = ['certificate-text'] as const;

/** Theme, texts, name and logo for the certificate PDF. `isLoaded`: not the standard values while waiting. */
export function useCertificateLook(): { look: CertificateLook; isLoaded: boolean } {
  const design = useDesignTokens();
  const site = useSiteSettings();
  const { data, isSuccess } = useQuery({
    queryKey: CERTIFICATE_TEXT_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data: row, error } = await supabase
        .from('admin_settings').select('value').eq('key', CERTIFICATE_TEXT_KEY).maybeSingle();
      if (error) throw error;
      return parseCertificateTexts(row?.value ?? null);
    },
  });
  return {
    look: {
      tokens: design.tokens,
      texts: data ?? parseCertificateTexts(null),
      siteName: site.siteName,
      siteTexts: site.siteTexts,
      siteUrl: publicSiteUrl(site.siteUrl),
      logoUrl: site.logoUrl,
      ownerName: site.ownerNameRaw,
    },
    isLoaded: isSuccess && design.isLoaded && site.isLoaded,
  };
}
