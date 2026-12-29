/** Pages whose URL carries a one-time token: never to analytics. */
export function isAnalyticsExcludedPath(pathname: string): boolean {
  return pathname === '/auth/confirm' || pathname.startsWith('/auth/confirm/');
}
