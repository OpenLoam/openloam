import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { siteTextsIn } from '@/lib/siteName';

/** The site's name and tagline in the visitor's language. */
export function useSiteName(): { siteName: string; siteTagline: string } {
  const { language } = useLanguage();
  return siteTextsIn(useSiteSettings(), language);
}
