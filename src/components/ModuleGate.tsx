import { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useModules } from '@/hooks/useModules';
import { isPathEnabled } from '@/modules/registry';
import NotFound from '@/pages/NotFound';

/**
 * Wraps `<Routes>`. A public path belonging to a disabled module shows 404.
 * While loading the default applies (everything on), so no 404 flashes by.
 * Admin (`/admin`) and logged-in pages are owned by no module and are not affected.
 */
export function ModuleGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { enabled } = useModules();
  if (!isPathEnabled(enabled, pathname)) return <NotFound />;
  return <>{children}</>;
}
