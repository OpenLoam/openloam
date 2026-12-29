/** For addresses that end up outside the site. Not configured ⇒ the placeholder, which would be a dead link. */
export function publicSiteUrl(configured: string): string {
  return !configured || /^https?:\/\/([^/]+\.)?example\.com(\/|$)/.test(configured) ? window.location.origin : configured;
}
