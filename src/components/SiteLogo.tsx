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
 * The size of each logo that has loaded. Every page mounts its own header, and an image has no width until
 * it has loaded again, so the header would first be measured as if the logo took up no room.
 */
const loadedSizes = new Map<string, { width: number; height: number }>();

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
    const { logoUrl } = settings;
    return (
      <img
        src={logoUrl}
        alt={settings.siteName || settings.ownerName}
        className={`${heightClass} w-auto ${className}`}
        // Only the proportions matter: the height comes from the class, and the browser reserves the width.
        {...loadedSizes.get(logoUrl)}
        onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
          // An SVG without a size of its own can report 0.
          if (width > 0 && height > 0) loadedSizes.set(logoUrl, { width, height });
        }}
      />
    );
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
