import { assertEquals, assertStringIncludes } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { checkProposal, readableDesign } from '../_shared/designProposal.ts';
import { type Deps, handleMcp } from './handler.ts';

const KEY = 'design_' + 'a1'.repeat(32);
const MODERN = '2026-07-28';

function setup(over: Partial<Deps> = {}) {
  const saved: unknown[] = [];
  const hashes: string[] = [];
  const deps: Deps = {
    validKey: (h) => { hashes.push(h); return Promise.resolve(true); },
    currentDesign: () => Promise.resolve({ colors: { primary: '#3d664b' } }),
    addProposal: (_h, name, note, changes) => { saved.push({ name, note, changes }); return Promise.resolve('saved'); },
    ...over,
  };
  const send = (body: unknown, headers: Record<string, string> = {}, method = 'POST') =>
    handleMcp(new Request('https://x.test/design-mcp', {
      method, headers: { Authorization: `Bearer ${KEY}`, ...headers },
      ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    }), deps);
  return { saved, hashes, send };
}
const legacy = (method: string, params?: unknown) => ({ jsonrpc: '2.0', id: 1, method, params });
const modern = (method: string, params: Record<string, unknown> = {}) =>
  ({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} } } });
const modernHeaders = (method: string, name?: string) => ({ 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...(name ? { 'Mcp-Name': name } : {}) });

Deno.test('without a valid key nothing is answered, whatever is asked', async () => {
  const no = setup({ validKey: () => Promise.resolve(false) });
  assertEquals((await no.send(legacy('initialize'))).status, 401);
  assertEquals((await no.send(legacy('tools/list'))).status, 401);
  const { send, hashes } = setup();
  for (const auth of ['', 'Bearer x', `Basic ${KEY}`, `Bearer ${KEY}0`, 'Bearer design_' + 'zz'.repeat(32)]) {
    assertEquals((await send(legacy('tools/list'), { Authorization: auth })).status, 401);
  }
  assertEquals(hashes, []); // malformed keys never reach the database
});

Deno.test('the key is passed on only as a hash', async () => {
  const { send, hashes } = setup();
  await send(legacy('ping'));
  assertEquals(hashes[0].length, 64);
  assertEquals(hashes[0].includes('a1a1a1'), false);
});

Deno.test('a failing key check closes, without details', async () => {
  const res = await setup({ validKey: () => Promise.reject(new Error('db secret')) }).send(legacy('ping'));
  assertEquals([res.status, await res.json()], [500, { error: 'unavailable' }]);
});

Deno.test('OPTIONS starts the function, GET and DELETE are refused', async () => {
  const { send } = setup();
  assertEquals((await send(null, {}, 'OPTIONS')).status, 204);
  assertEquals((await send(null, {}, 'GET')).status, 405);
  assertEquals((await send(null, {}, 'DELETE')).status, 405);
});

Deno.test('older clients: handshake, version, notification, unknown method', async () => {
  const { send } = setup();
  const init = async (v: string) => (await (await send(legacy('initialize', { protocolVersion: v }))).json()).result;
  assertEquals((await init('2025-06-18')).protocolVersion, '2025-06-18');
  assertEquals((await init('1999-01-01')).protocolVersion, '2025-11-25');
  assertEquals((await init('2025-06-18')).capabilities, { tools: {} });
  const note = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assertEquals([note.status, await note.text()], [202, '']);
  assertEquals((await (await send(legacy('resources/list'))).json()).error.code, -32601);
});

Deno.test('newer clients: discover, headers must agree with the body, version is checked', async () => {
  const { send } = setup();
  const d = (await (await send(modern('server/discover'), modernHeaders('server/discover'))).json()).result;
  assertEquals([d.resultType, d.supportedVersions[0]], ['complete', MODERN]);
  const mismatch = await send(modern('tools/call', { name: 'propose_design' }), modernHeaders('tools/call', 'get_design'));
  assertEquals([mismatch.status, (await mismatch.json()).error.code], [400, -32020]);
  const body = modern('tools/list'); body.params._meta['io.modelcontextprotocol/protocolVersion'] = '2030-01-01';
  const old = await send(body, modernHeaders('tools/list'));
  assertEquals([old.status, (await old.json()).error.code], [400, -32022]);
  assertEquals((await send(modern('nope'), modernHeaders('nope'))).status, 404);
  assertEquals((await (await send(modern('tools/list'), modernHeaders('tools/list'))).json()).result.tools.length, 2);
});

Deno.test('broken requests', async () => {
  const { send } = setup();
  assertEquals((await send('{')).status, 400);
  assertEquals((await send([legacy('ping')])).status, 400);
  assertEquals((await send('x'.repeat(40_000))).status, 413);
});

const call = (name: string, args?: unknown) => legacy('tools/call', { name, arguments: args });

Deno.test('get_design gives the theme and the fonts', async () => {
  const r = (await (await setup().send(call('get_design'))).json()).result;
  const data = JSON.parse(r.content[0].text);
  assertEquals(data.current.colors.primary, '#3d664b');
  assertEquals(data.fonts.serif.includes('lora'), true);
});

Deno.test('propose_design saves only what is valid and says what is wrong', async () => {
  const { send, saved } = setup();
  const ok = (await (await send(call('propose_design', { name: ' Calm  forest ', changes: { colors: { primary: '#224433', accent: null }, autoContrast: true } }))).json()).result;
  assertEquals(ok.isError, false);
  assertEquals(saved, [{ name: 'Calm forest', note: '', changes: { colors: { primary: '#224433', accent: null }, autoContrast: true } }]);

  const bad = (await (await send(call('propose_design', { name: 'x', changes: { colors: { primary: 'red;}' }, hero: { imageUrl: 'https://evil.test/x.png' }, typography: { headingFont: 'comic-sans' } } }))).json()).result;
  assertEquals(bad.isError, true);
  for (const part of ['colors.primary', 'hero.imageUrl: unknown field', 'headingFont']) assertStringIncludes(bad.content[0].text, part);
  assertEquals(saved.length, 1);
  assertEquals((await (await send(call('delete_everything'))).json()).error.code, -32602);
});

Deno.test('a full list and a database error are reported without details', async () => {
  const args = { name: 'x', changes: { shape: { radius: 4 } } };
  const full = (await (await setup({ addProposal: () => Promise.resolve('full') }).send(call('propose_design', args))).json()).result;
  assertEquals([full.isError, full.content[0].text.includes('full')], [true, true]);
  const err = await (await setup({ addProposal: () => Promise.reject(new Error('db secret')) }).send(call('propose_design', args))).json();
  assertEquals(err.error, { code: -32603, message: 'Internal error' });
});

Deno.test('checkProposal: prototype names, wrong types, empty and too long', () => {
  const errors = (input: unknown) => { const r = checkProposal(input); return r.ok ? [] : r.errors; };
  assertEquals(errors({ name: 'x', changes: JSON.parse('{"__proto__":{"a":1},"constructor":{"b":1}}') }).length, 2);
  assertEquals(errors({ name: 'x', changes: { colors: { toString: '#112233' } } }), ['changes.colors.toString: unknown field']);
  assertEquals(errors({ name: 'x', changes: { shape: { radius: 4.5 } } }).length, 1);
  assertEquals(errors({ name: 'x', changes: { colors: { primary: null } } }).length, 1);
  assertEquals(errors({ name: 'x', changes: { hero: {} } }), ['changes: nothing to change']);
  assertEquals(errors({ name: 'x'.repeat(61), note: 'x'.repeat(501), changes: { autoContrast: 1 }, css: 'a{}' }).length, 4);
  assertEquals(errors(null).length, 1);
});

Deno.test('readableDesign: only the fields that can be proposed, broken theme gives none', () => {
  const raw = JSON.stringify({ v: 1, preset: 'x', colors: { primary: '#112233' }, hero: { style: 'image', imageUrl: 'https://a.test/b.png', solidColor: { custom: '#445566' } }, pageHeroes: {} });
  const d = readableDesign(raw, null) as Record<string, Record<string, unknown>>;
  assertEquals(d.colors, { primary: '#112233', surface: 'light' });
  assertEquals(d.hero, { solidColor: '#445566' });
  assertEquals('pageHeroes' in d, false);
  assertEquals((readableDesign('{', '#abcdef').colors as Record<string, unknown>).primary, '#abcdef');
});
