import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useInstructorBilling } from '@/hooks/useInstructorBilling';
import { useTeamMode } from '@/hooks/useTeamMode';
import { useUnsettledFees } from '@/hooks/useUnsettledFees';
import { feesReturnParam } from '@/lib/instructorBilling';
import { feesTabVisible } from '@/lib/instructorFeesModule';

/**
 * Whether the signed-in admin or instructor sees the Fees tab. An instructor's own
 * unsettled fees only matter while the module or team mode is off, so they are not queried before the
 * settings have arrived. Settings that cannot be read count as off: then the fees are checked.
 */
export function useFeesTabVisible(searchParams: URLSearchParams): boolean {
  const { user, isAdmin, isInstructor } = useAuth();
  const { billing, isLoaded: billingLoaded, isError: billingError } = useInstructorBilling();
  const { enabled: teamMode, isLoaded: teamModeLoaded, isError: teamModeError } = useTeamMode();
  const charging = billing.enabled;

  const settingsKnown = (billingLoaded || billingError) && (teamModeLoaded || teamModeError);
  const checkOwn = isInstructor && settingsKnown && !(teamMode && charging);
  const unsettled = useUnsettledFees(isAdmin ? 'all' : checkOwn ? user?.id ?? null : null);

  // The return from Stripe (`?fees=…`) is a new page load, and the payment may have settled the last
  // fee. The tab stays for this visit, so that the instructor sees that the payment went through.
  const [returnedFromStripe] = useState(() => feesReturnParam(searchParams.get('fees')) !== null);

  return returnedFromStripe || feesTabVisible({ teamMode, charging, unsettled });
}
