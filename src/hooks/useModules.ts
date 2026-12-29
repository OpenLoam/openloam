import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { isPathEnabled } from '@/modules/registry';
import {
  DEFAULT_MODULE_SETTINGS, MODULES_KEY, parseModuleSettings, type ModuleId, type ModuleSettings,
} from '@/modules/settings';

export const MODULES_QUERY_KEY = ['modules'] as const;

/**
 * Reads the module settings from admin_settings (`modules`). A shared
 * React Query entry. Until the data has arrived (or on error) the default applies, i.e.
 * everything on — no flashing 404 during loading. `isLoaded` is true only after
 * a successful read; the admin UI locks the checkboxes until then.
 */
export function useModules(): {
  settings: ModuleSettings;
  enabled: ModuleSettings['enabled'];
  isEnabled: (id: ModuleId) => boolean;
  /**
   * Whether an internal path (e.g. `/blog/x?y=1`) leads to an enabled module.
   * Use for links to other modules, so that disabled modules are not
   * linked to. Paths without an owning module ⇒ true.
   */
  isPathEnabled: (path: string) => boolean;
  /**
   * Whether the site may sell. The ONLY place in the frontend that decides this — show
   * price/buy button only when true, otherwise `ContactToBuy`. Corresponds to
   * `paymentsAllowed()` in supabase/functions/_shared/payments.ts (which
   * enforces the lock in checkout). Later: licence AND the admin's choice.
   */
  paymentsAllowed: boolean;
  isLoaded: boolean;
  /** Also true after an error or while offline, so that nobody waits for ever. */
  isSettled: boolean;
} {
  const { data, isSuccess, isError, isPaused } = useQuery({
    queryKey: MODULES_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings')
        .select('value')
        .eq('key', MODULES_KEY)
        .maybeSingle();
      // Throw on read error: otherwise "everything on" is cached as a success, the admin's
      // checkboxes are unlocked and the next save overwrites real
      // disablings. Publicly the default (everything on) applies anyway via `data ??`.
      if (error) throw error;
      return parseModuleSettings(data?.value ?? null);
    },
    staleTime: 5 * 60 * 1000,
  });

  const isSettled = isSuccess || isError || isPaused;
  const settings = data ?? DEFAULT_MODULE_SETTINGS;
  return useMemo(
    () => ({
      settings,
      enabled: settings.enabled,
      isEnabled: (id: ModuleId) => settings.enabled[id] !== false,
      isPathEnabled: (path: string) => isPathEnabled(settings.enabled, path.split(/[?#]/)[0]),
      paymentsAllowed: settings.enabled.payments !== false,
      isLoaded: isSuccess,
      isSettled,
    }),
    [settings, isSuccess, isSettled],
  );
}
