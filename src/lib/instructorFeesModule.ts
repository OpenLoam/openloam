/**
 * The instructor fees as a module. The module's switch is `instructor_billing.enabled`, the
 * value the database reads when it creates fees, so it is never stored in the `modules` JSON.
 * It is combined with team mode here, in admin only: `useModules()` runs for every visitor.
 */

/** Whether fees or statements remain to be settled. `error` = could not be checked. */
export type UnsettledFees = 'loading' | 'none' | 'some' | 'error';

/** Not settled: a fee not yet paid or credited, a statement not yet paid or cancelled. */
export const UNSETTLED_FEE_STATUSES = ['pending', 'billed'] as const;
export const UNSETTLED_STATEMENT_STATUSES = ['open', 'invoiced'] as const;

/**
 * Whether the Fees tab shows: in team mode while fees are charged, and otherwise while something is
 * unsettled or that could not be checked, because a debt must not disappear silently. `unsettled` is
 * everyone's fees for an admin and the instructor's own for an instructor.
 */
export function feesTabVisible({ teamMode, charging, unsettled }: {
  teamMode: boolean; charging: boolean; unsettled: UnsettledFees;
}): boolean {
  return (teamMode && charging) || unsettled === 'some' || unsettled === 'error';
}

/**
 * Whether the module's checkbox can be changed. Turning it on requires team mode. Turning it off is
 * always possible, otherwise the database would go on creating fees with no way to stop it.
 */
export function canToggleFees({ teamMode, charging }: { teamMode: boolean; charging: boolean }): boolean {
  return charging || teamMode;
}
