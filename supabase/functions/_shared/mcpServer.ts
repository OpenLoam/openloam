/**
 * The MCP protocol for the site's own servers: key check, JSON-RPC and the two generations of the
 * protocol. The caller says what a key may do and which tools it sees; a tool that is not in that list cannot be
 * called either, and gets the same answer as a tool that does not exist.
 *
 * Streamable HTTP without sessions or streams:
 *  - 2026-07-28: every request carries its version in `_meta`, `server/discover` instead of a handshake
 *  - 2025-11-25 and earlier: `initialize` first
 */
export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
}
export interface ToolResult { [key: string]: unknown; content: { type: 'text'; text: string }[]; isError: boolean }
export const toolText = (text: string | string[], isError = false): ToolResult =>
  ({ content: [text].flat().map((t) => ({ type: 'text' as const, text: t })), isError });

export interface McpServer<K> {
  log: string;
  info: { name: string; title: string; version: string };
  /** The title to show instead of `info.title`. Asked only when the server presents itself, and never stops a request. */
  title?(): Promise<string>;
  /** Has the key as its first group. A malformed key never reaches the database. */
  authorization: RegExp;
  /** What the key (as SHA-256, hex) may do; null = not valid. Runs on every request, whatever is asked. */
  authenticate(hash: string): Promise<K | null | 'rate_limited'>;
  /** Largest request in characters, when the key may send long texts. */
  maxBody?(key: K): number | undefined;
  instructions(key: K): string;
  tools(key: K): Tool[];
  call(name: string, args: unknown, key: K, hash: string): Promise<ToolResult>;
}

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const MAX_BODY = 32_000;

type Id = string | number | null;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const rpcError = (id: Id, code: number, message: string, status = 200, data?: unknown) =>
  json({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } }, status);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function serveMcp<K>(req: Request, server: McpServer<K>): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });

  const secret = server.authorization.exec(req.headers.get('Authorization') ?? '')?.[1];
  const hash = secret ? await sha256(secret) : '';
  let key: K;
  try {
    const found = hash ? await server.authenticate(hash) : null;
    if (found === null) return json({ error: 'invalid_key' }, 401, { 'WWW-Authenticate': 'Bearer' });
    if (found === 'rate_limited') return json({ error: 'rate_limited' }, 429, { 'Retry-After': '60' });
    key = found as K;
  } catch (e) {
    console.error(`[${server.log}] could not check the key:`, e);
    return json({ error: 'unavailable' }, 500);
  }

  const raw = await req.text();
  if (raw.length > (server.maxBody?.(key) ?? MAX_BODY)) return rpcError(null, -32600, 'Request too large', 413);
  let msg: unknown;
  try { msg = JSON.parse(raw); } catch { return rpcError(null, -32700, 'Parse error', 400); }
  if (!isObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(null, -32600, 'Invalid request', 400);
  const { method } = msg;
  // A notification (e.g. notifications/initialized) gets no answer.
  if (msg.id === undefined) return new Response(null, { status: 202 });
  if (typeof msg.id !== 'string' && typeof msg.id !== 'number') return rpcError(null, -32600, 'Invalid request', 400);
  const id = msg.id;
  const params = isObject(msg.params) ? msg.params : {};

  const meta = isObject(params._meta) ? params._meta : {};
  const version = meta['io.modelcontextprotocol/protocolVersion'];
  const modern = version !== undefined;
  if (modern) {
    if (version !== MODERN) {
      return rpcError(id, -32022, 'Unsupported protocol version', 400, { supported: [MODERN, ...LEGACY], requested: version });
    }
    // The headers must say the same as the body, so that a proxy and the server never see different calls.
    const expected: [string, unknown][] = [['MCP-Protocol-Version', version], ['Mcp-Method', method]];
    if (method === 'tools/call') expected.push(['Mcp-Name', params.name]);
    const wrong = expected.find(([h, v]) => req.headers.get(h) !== v);
    if (wrong) return rpcError(id, -32020, `Header mismatch: ${wrong[0]}`, 400);
  }

  const result = (r: Record<string, unknown>, info: unknown = server.info) =>
    json({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...r, _meta: { 'io.modelcontextprotocol/serverInfo': info } } : r });
  const present = async () => {
    try { return { ...server.info, title: (await server.title?.()) || server.info.title }; } catch (e) {
      console.error(`[${server.log}] could not read the title:`, e);
      return server.info;
    }
  };
  const cache = modern ? { ttlMs: 300_000, cacheScope: 'private' } : {};

  try {
    if (modern && method === 'server/discover') {
      return result({ supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, instructions: server.instructions(key), ...cache }, await present());
    }
    if (!modern && method === 'initialize') {
      const asked = params.protocolVersion;
      return result({
        protocolVersion: LEGACY.includes(asked as string) ? asked : LEGACY[0],
        capabilities: { tools: {} }, serverInfo: await present(), instructions: server.instructions(key),
      });
    }
    if (!modern && method === 'ping') return result({});
    if (method === 'tools/list') return result({ tools: server.tools(key), ...cache });
    if (method === 'tools/call') {
      if (!server.tools(key).some((t) => t.name === params.name)) return rpcError(id, -32602, 'Unknown tool');
      return result(await server.call(params.name as string, params.arguments ?? {}, key, hash));
    }
    return rpcError(id, -32601, 'Method not found', modern ? 404 : 200);
  } catch (e) {
    console.error(`[${server.log}]`, method, e);
    return rpcError(id, -32603, 'Internal error');
  }
}
