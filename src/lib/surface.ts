/**
 * Where a dark theme applies. Admin and the participants' area stay light: they have fixed
 * status colours that are made for a light surface. The FOUC script in index.html has the same
 * list (a test compares them).
 */
export const LIGHT_AREAS = ['/admin', '/app'] as const;

export function isLightArea(pathname: string): boolean {
  return LIGHT_AREAS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
