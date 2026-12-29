import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useModules } from '@/hooks/useModules';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import {
  checkLink, fetchLinkTargets, LINK_TARGET_KEYS, parseLink, STORED_GROUPS, type LinkCheck, type LinkTarget, type StoredGroup,
} from '@/lib/linkTargets';
import { publicSiteUrl } from '@/lib/publicSiteUrl';

type Lists = Partial<Record<StoredGroup, LinkTarget[]>>;

/** The link targets of the wanted groups: one shared query per group, and none for a group that nobody asks for. */
export function useLinkTargets(wanted: readonly StoredGroup[]): { lists: Lists; isLoading: boolean; failed: StoredGroup[] } {
  return useQueries({
    queries: STORED_GROUPS.map((group) => ({
      queryKey: LINK_TARGET_KEYS[group], queryFn: fetchLinkTargets[group],
      enabled: wanted.includes(group), staleTime: 60_000, retry: 1,
    })),
    combine: (results) => ({
      lists: Object.fromEntries(STORED_GROUPS.map((group, i) => [group, results[i].data])) as Lists,
      isLoading: results.some((r) => r.isLoading),
      failed: STORED_GROUPS.filter((_, i) => results[i].isError && !results[i].data),
    }),
  });
}

/**
 * Checks links against the site's own pages. Reads only the lists that the links need, so any number of
 * links costs at most one query per type of page.
 */
export function useLinkChecks(hrefs: readonly string[]): (href: string) => LinkCheck | null {
  const siteUrl = publicSiteUrl(useSiteSettings().siteUrl);
  const { isPathEnabled } = useModules();
  const wanted = useMemo(() => {
    const groups = new Set(hrefs.map((href) => parseLink(href, siteUrl)?.group));
    return STORED_GROUPS.filter((group) => groups.has(group));
  }, [hrefs, siteUrl]);
  const { lists } = useLinkTargets(wanted);
  return useMemo(() => (href) => {
    const ref = parseLink(href, siteUrl);
    return ref && checkLink(ref, ref.group === 'builtin' ? undefined : lists[ref.group], isPathEnabled);
  }, [lists, siteUrl, isPathEnabled]);
}
