import { useSiteName } from '@/hooks/useSiteName';
import { useSiteSettings, type SiteSettings } from '@/hooks/useSiteSettings';

interface SiteLogoProps {
  /** Height class shared by the image and the text placeholder, e.g. `h-[60px]` or `h-10`. */
  heightClass: string;
  /** Text size of the placeholder wordmark. */
  textClass?: string;
  className?: string;
  /** What to show instead of the saved settings; the header has its own, partly cached. */
  content?: Pick<SiteSettings, 'logoUrl' | 'siteName' | 'isLoaded'>;
}

/**
 * The site's logo, or a neutral wordmark with the site name until admin has chosen a logo.
 * New installations ship without a logo file, so nothing personal is shown.
 * While the settings are loading an empty box of the same height is rendered, so a site
 * with an uploaded logo does not flash the wordmark first.
 */
export function SiteLogo({ heightClass, textClass = 'text-xl', className = '', content }: SiteLogoProps) {
  const saved = useSiteSettings();
  const { siteName } = useSiteName();
  const settings = { ownerName: saved.ownerName, ...(content ?? { ...saved, siteName }) };
  if (settings.logoUrl) {
    return <img src={settings.logoUrl} alt={settings.siteName || settings.ownerName} className={`${heightClass} w-auto ${className}`} />;
  }
  if (!settings.isLoaded) {
    return <span aria-hidden="true" className={`${heightClass} inline-block ${className}`} />;
  }
  return (
    <span className={`${heightClass} inline-flex items-center font-display font-semibold tracking-tight ${textClass} ${className}`}>
      {settings.siteName}
    </span>
  );
}
