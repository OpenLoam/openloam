import { useEffect, useRef } from 'react';

export type AdminUrlTab = 'installningar' | 'connections' | 'betalningar' | 'avgifter';

/**
 * Selects the admin tab in the URL: the Stripe Connect return (`/admin?tab=betalningar&stripe=…`)
 * lands on Payments, and card payment of instructor fees (`/admin?tab=avgifter&fees=…`) on Fees.
 *
 * `?tab=installningar` and `?tab=connections` can be linked to.
 *
 * The tab is selected only once it is visible: Fees depends on team mode, the fee setting and
 * unsettled fees, which load after the first render. It is selected once per value: turning a module
 * on or off later changes `tabVisible`, which must not move the admin back to the tab in the URL.
 */
export function useAdminUrlTab(
  searchParams: URLSearchParams,
  tabVisible: (tab: string) => boolean,
  select: (tab: AdminUrlTab) => void,
) {
  const applied = useRef<string | null>(null);
  const tabParam = searchParams.get('tab');
  useEffect(() => {
    if (tabParam === null) applied.current = null;
    if (tabParam === null || applied.current === tabParam) return;
    // A Stripe return addressed to Settings (sent before the move, 2026-12-12) goes to Payments,
    // where the connection card now lives.
    const target = tabParam === 'installningar' && searchParams.has('stripe') ? 'betalningar' : tabParam;
    if ((target === 'installningar' || target === 'connections' || target === 'betalningar' || target === 'avgifter') && tabVisible(target)) {
      applied.current = tabParam;
      select(target);
    }
  }, [tabParam, searchParams, tabVisible, select]);
}
