import { Helmet } from 'react-helmet-async';
import { useSiteName } from '@/hooks/useSiteName';

/**
 * The browser tab's title: "<title> — <site name>". Every page needs one, otherwise the previous page's
 * title stays. Pages with more to say to search engines set `<title>` in their own `<Helmet>` instead.
 */
export function PageTitle({ title }: { title: string }) {
  const { siteName } = useSiteName();
  return <Helmet><title>{[title, siteName].filter(Boolean).join(' — ')}</title></Helmet>;
}
