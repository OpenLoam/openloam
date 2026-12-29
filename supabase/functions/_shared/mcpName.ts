/**
 * What the site's MCP server is called: "example.com MCP". Shown to the AI client by site-mcp, and suggested as the
 * connector's name in Admin → Settings → AI assistants (src/lib/mcpName.ts, kept in step by mcpNameSync.test.ts).
 */
export function mcpServerName(siteUrl: string | null | undefined): string {
  const host = (siteUrl ?? '').trim().replace(/^https?:\/\//i, '').split(/[/?#]/)[0].replace(/^www\./i, '').toLowerCase();
  return host ? `${host} MCP` : 'MCP';
}
