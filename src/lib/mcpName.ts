/** The suggested name of the AI connector: "example.com MCP". The same as `_shared/mcpName.ts` (mcpNameSync.test.ts). */
export function mcpServerName(siteUrl: string | null | undefined): string {
  const host = (siteUrl ?? '').trim().replace(/^https?:\/\//i, '').split(/[/?#]/)[0].replace(/^www\./i, '').toLowerCase();
  return host ? `${host} MCP` : 'MCP';
}
