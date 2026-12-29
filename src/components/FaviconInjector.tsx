import { useEffect } from 'react';
import { useSiteSettings } from '@/hooks/useSiteSettings';

export function FaviconInjector() {
  const settings = useSiteSettings();

  useEffect(() => {
    if (!settings.faviconUrl) return;
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = settings.faviconUrl;
  }, [settings.faviconUrl]);

  return null;
}
