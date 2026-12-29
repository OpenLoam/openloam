import { EMAIL_EN, EMAIL_PACKS } from '../_shared/emailTexts.generated.ts';
import { assert, assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { type BadgeCertificate, startOfDay } from './credential.ts';
import { type Deps, handleBadges } from './handler.ts';
import { findCertificate, findSite } from './lookup.ts';

// Every key here is made when the test runs and exists only in memory.
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
async function throwawayKey(modulusLength = 2048) {
  const pair = await crypto.subtle.generateKey({ ...RS256, modulusLength, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']) as CryptoKeyPair;
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const { kty, n, e } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { pkcs8: btoa(String.fromCharCode(...der)), jwk: { kty, n, e } };
}
const CURRENT = await throwawayKey();
const PREVIOUS = await throwawayKey();
const oldKeys = (...keys: unknown[]) => btoa(JSON.stringify({ keys }));

const SITE = 'https://school.example';
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const COURSE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const CERT: BadgeCertificate = {
  id: ID, participant_name: 'Åsa Öberg 😀', course_title: 'Grunder i odling', language: 'sv', issued_on: '2026-12-20', course_id: COURSE,
};

function setup(env: Record<string, string> = { OPEN_BADGES_PRIVATE_KEY: CURRENT.pkcs8 }, cert: BadgeCertificate | null = CERT) {
  const asked: string[] = [];
  const deps: Deps = {
    env: (name) => env[name],
    site: () => Promise.resolve({ siteUrl: `${SITE}/`, siteName: 'The School' }),
    certificate: (id) => { asked.push(id); return Promise.resolve(id === cert?.id ? cert : null); },
  };
  const get = (path: string, method = 'GET') => handleBadges(new Request(`https://x.test/open-badges/${path}`, { method }), deps);
  return { asked, get };
}

const bytesOf = (part: string) => Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const decode = (part: string) => JSON.parse(new TextDecoder().decode(bytesOf(part)));
const encode = (value: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Checks a badge the way section 8.2.6 says: only with what is public, fetched from the address in `kid`. */
async function verify(jws: string, get: (path: string) => Promise<Response>): Promise<boolean> {
  const [head, body, signature] = jws.split('.');
  const { kid } = decode(head);
  assert(kid.startsWith(`${SITE}/badges/`));
  const res = await get(kid.slice(`${SITE}/badges/`.length));
  if (!res.ok) return false;
  const key = await crypto.subtle.importKey('jwk', await res.json(), RS256, false, ['verify']);
  return crypto.subtle.verify(RS256, key, bytesOf(signature), new TextEncoder().encode(`${head}.${body}`));
}

Deno.test('the badge verifies against the published key, and follows sections 5.2 and 8.2', async () => {
  const { get } = setup();
  const res = await get(ID);
  assertEquals([res.status, res.headers.get('Content-Type'), res.headers.get('Cache-Control')], [200, 'text/plain; charset=utf-8', 'no-store']);
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
  const jws = await res.text();
  assert(await verify(jws, get));

  const [header, payload] = jws.split('.').slice(0, 2).map(decode);
  assertEquals(Object.keys(header).sort(), ['alg', 'kid', 'typ']); // others are not allowed
  assertEquals([header.alg, header.typ], ['RS256', 'JWT']);
  assertEquals(payload.iss, payload.issuer.id);
  assertEquals(payload.jti, payload.id);
  assertEquals(payload.sub, payload.credentialSubject.id);
  assertEquals(payload.nbf * 1000, Date.parse(payload.validFrom));
  assertEquals(payload.id, `${SITE}/badges/${ID}`);
});

Deno.test('a changed badge does not verify', async () => {
  const { get } = setup();
  const [head, body, signature] = (await (await get(ID)).text()).split('.');
  assertEquals(await verify(`${head}.${encode({ ...decode(body), name: 'Another course' })}.${signature}`, get), false);
  assertEquals(await verify(`${head}.${body}.${signature.slice(0, 20)}AAAAAAAA${signature.slice(28)}`, get), false);
});

Deno.test('a badge signed with another key does not verify', async () => {
  const { get } = setup();
  const [head, body] = (await (await get(ID)).text()).split('.');
  const other = (await (await setup({ OPEN_BADGES_PRIVATE_KEY: PREVIOUS.pkcs8 }).get(ID)).text()).split('.')[2];
  assertEquals(await verify(`${head}.${body}.${other}`, get), false);
});

Deno.test('after a rotation old badges still verify, and new ones use the new key', async () => {
  const before = await (await setup({ OPEN_BADGES_PRIVATE_KEY: PREVIOUS.pkcs8 }).get(ID)).text();
  const { get } = setup({ OPEN_BADGES_PRIVATE_KEY: CURRENT.pkcs8, OPEN_BADGES_OLD_PUBLIC_KEYS: oldKeys(PREVIOUS.jwk) });
  const now = await (await get(ID)).text();
  assert(await verify(before, get));
  assert(await verify(now, get));
  const { keys } = await (await get('keys')).json();
  assertEquals(keys.map((k: { n: string }) => k.n), [CURRENT.jwk.n, PREVIOUS.jwk.n]);
  assertEquals(keys.map((k: { kid: string }) => k.kid), [now, before].map((b) => decode(b.split('.')[0]).kid));
  // Dropped (a leaked key): the old badge no longer verifies.
  assertEquals(await verify(before, setup().get), false);
});

Deno.test('the published keys never have a private member, even if one ends up among the old keys', async () => {
  const { get } = setup({ OPEN_BADGES_PRIVATE_KEY: CURRENT.pkcs8, OPEN_BADGES_OLD_PUBLIC_KEYS: oldKeys({ ...PREVIOUS.jwk, d: 'x', p: 'x' }) });
  const { keys } = await (await get('keys')).json();
  assertEquals(keys.length, 2);
  for (const key of keys) assertEquals(Object.keys(key).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
});

Deno.test('revoked, unknown and malformed ids look the same', async () => {
  // The lookup only gives valid certificates (next test), so a revoked one is null here.
  const answers = [];
  const { get, asked } = setup(undefined, null);
  for (const path of [ID, '11111111-1111-4111-8111-111111111111', 'x', '', `${ID}/x`, "' or 1=1", 'keys/x', 'keys/__proto__']) {
    const res = await get(path);
    answers.push([res.status, await res.text(), JSON.stringify([...res.headers])]);
  }
  for (const a of answers) assertEquals(a, answers[0]);
  assertEquals(answers[0][0], 404);
  assertEquals(asked.length, 2); // malformed ids never reach the database
});

Deno.test('the lookup asks for one certificate that is not revoked, and only the columns the badge needs', async () => {
  const urls: URL[] = [];
  const db = createClient('https://db.test', 'anon', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input) => { urls.push(new URL(String(input))); return Promise.resolve(Response.json([])); } },
  });
  assertEquals(await findCertificate(db, ID), null);
  assertEquals(urls[0].pathname, '/rest/v1/certificates');
  assertEquals([urls[0].searchParams.get('id'), urls[0].searchParams.get('revoked_at')], [`eq.${ID}`, 'is.null']);
  assertEquals(urls[0].searchParams.get('select')?.split(',').sort(), ['course_id', 'course_title', 'id', 'issued_on', 'language', 'participant_name']);
});

Deno.test('only name, course and date, plus ids, addresses and fixed text', async () => {
  // More than the function asks for: must not follow along.
  const row = { ...CERT, user_id: 'the-user-id', email: 'asa@school.example', revoked_reason: 'manual', issued_by: 'the-admin' };
  const { get } = setup(undefined, row);
  const text = JSON.stringify(decode((await (await get(ID)).text()).split('.')[1]));
  for (const extra of ['the-user-id', 'asa@', 'the-admin', 'manual', 'emailAddress']) assert(!text.includes(extra), extra);

  const payload = JSON.parse(text);
  assertEquals(payload.credentialSubject, {
    id: `urn:uuid:${ID}`,
    type: ['AchievementSubject'],
    identifier: [{ type: 'IdentityObject', hashed: false, identityHash: CERT.participant_name, identityType: 'name' }],
    achievement: {
      id: `urn:uuid:${COURSE}`, type: ['Achievement'], achievementType: 'CertificateOfCompletion', name: CERT.course_title,
      description: 'Deltagaren har genomfört kursen.', criteria: { narrative: 'Utfärdaren har bekräftat att deltagaren har genomfört kursen.' }, inLanguage: 'sv',
    },
  });
  assertEquals([payload.validFrom, payload.nbf], ['2026-12-20T00:00:00+01:00', Date.UTC(2026, 11, 19, 23) / 1000]);
  assertEquals(payload.evidence[0].id, `${SITE}/intyg/${ID}`);
  assertEquals(payload.issuer, { id: `${SITE}/badges/issuer`, type: ['Profile'], name: 'The School', url: `${SITE}/` });
  assertEquals(Object.keys(payload).sort(), [
    '@context', 'credentialSchema', 'credentialSubject', 'evidence', 'id', 'iss', 'issuer', 'jti', 'name', 'nbf', 'sub', 'type', 'validFrom',
  ]);
});

Deno.test('English for a language without a pack, and a deleted course still gives a badge', async () => {
  const { get } = setup(undefined, { ...CERT, language: 'xx', course_id: null });
  const payload = decode((await (await get(ID)).text()).split('.')[1]);
  assertEquals(payload.credentialSubject.achievement.id, `${SITE}/badges/${ID}#achievement`);
  assertEquals(payload.credentialSubject.achievement.description, 'The participant has completed the course.');
  assertEquals(payload.evidence[0].id, `${SITE}/certificate/${ID}`);
});

Deno.test('the badge is written in the language of the course when its pack is installed', async () => {
  for (const [language, pack] of Object.entries(EMAIL_PACKS)) {
    const payload = decode((await (await setup(undefined, { ...CERT, language }).get(ID)).text()).split('.')[1]);
    assertEquals(payload.credentialSubject.achievement.description, (pack.texts as typeof EMAIL_EN).badge.description);
  }
});

Deno.test('no key: 503 for everything but the status, and the database is not asked', async () => {
  const { get, asked } = setup({});
  for (const path of [ID, 'issuer', 'keys', 'keys/x', 'anything']) {
    const res = await get(path);
    assertEquals([res.status, await res.json()], [503, { error: 'integration_not_configured', integration: 'open_badges' }]);
  }
  assertEquals(await (await get('status')).json(), { available: false });
  assertEquals(asked, []);
  assertEquals(await (await setup().get('status')).json(), { available: true });
});

Deno.test('switched off with the old keys left: no new badges, old ones still verify', async () => {
  const before = await (await setup({ OPEN_BADGES_PRIVATE_KEY: PREVIOUS.pkcs8 }).get(ID)).text();
  const { get } = setup({ OPEN_BADGES_OLD_PUBLIC_KEYS: oldKeys(PREVIOUS.jwk) });
  assertEquals((await get(ID)).status, 503);
  assertEquals(await (await get('status')).json(), { available: false });
  assert(await verify(before, get));
});

Deno.test('a broken or weak key counts as no key, and is never written to the log', async () => {
  const weak = await throwawayKey(1024);
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  try {
    for (const value of ['not a key', CURRENT.pkcs8.slice(0, 200), weak.pkcs8]) {
      const { get } = setup({ OPEN_BADGES_PRIVATE_KEY: value, OPEN_BADGES_OLD_PUBLIC_KEYS: 'broken' });
      assertEquals((await get(ID)).status, 503);
      assertEquals(await (await get('status')).json(), { available: false });
    }
  } finally {
    console.error = original;
  }
  assertEquals(new Set(logged).size, 2); // the two fixed messages, whatever the value was
});

Deno.test('read-only, and an error reveals nothing', async () => {
  const { get } = setup();
  assertEquals((await get(ID, 'POST')).status, 405);
  assertEquals((await get(ID, 'OPTIONS')).status, 204);
  const original = console.error;
  console.error = () => {};
  try {
    const res = await handleBadges(new Request(`https://x.test/open-badges/${ID}`), {
      env: (name) => (name === 'OPEN_BADGES_PRIVATE_KEY' ? CURRENT.pkcs8 : undefined),
      site: () => Promise.reject(new Error('x')),
      certificate: () => Promise.reject(new Error('table and column names')),
    });
    assertEquals([res.status, await res.json()], [500, { error: 'server_error' }]);
  } finally {
    console.error = original;
  }
});

Deno.test('valid from midnight in Sweden, winter and summer and when the clocks change', () => {
  for (const [day, offset] of [
    ['2026-12-20', '+01:00'], ['2026-07-01', '+02:00'], ['2027-01-01', '+01:00'],
    ['2026-03-28', '+01:00'], ['2026-03-29', '+01:00'], ['2026-03-30', '+02:00'], // forward at 02:00 on the 29th
    ['2026-10-24', '+02:00'], ['2026-10-25', '+02:00'], ['2026-10-26', '+01:00'], // back at 03:00 on the 25th
  ]) {
    assertEquals(startOfDay(day), `${day}T00:00:00${offset}`);
    const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'medium' });
    assertEquals(clock.format(new Date(startOfDay(day))), `${day} 00:00:00`);
  }
});

/** The handler with the real lookups, against a database that answers with `settings`. */
function withSettings(settings: () => Response, env: Record<string, string> = {}) {
  const db = createClient('https://db.test', 'anon', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input) => Promise.resolve(String(input).includes('/admin_settings') ? settings() : Response.json([CERT])) },
  });
  const secrets: Record<string, string> = { OPEN_BADGES_PRIVATE_KEY: CURRENT.pkcs8, ...env };
  const read = (name: string) => secrets[name];
  return async (path: string) => {
    const original = console.error;
    console.error = () => {};
    try {
      return await handleBadges(new Request(`https://x.test/open-badges/${path}`), {
        env: read, site: () => findSite(db, read), certificate: (id) => findCertificate(db, id),
      });
    } finally {
      console.error = original;
    }
  };
}
const rows = (values: Record<string, string>) => () => Response.json(Object.entries(values).map(([key, value]) => ({ key, value })));

Deno.test('settings that cannot be read give 500, never a badge with a guessed issuer', async () => {
  const get = withSettings(() => Response.json({ message: 'permission denied' }, { status: 403 }), { SITE_URL: SITE, SITE_NAME: 'Fallback' });
  for (const path of [ID, 'issuer', 'keys', 'status']) {
    const res = await get(path);
    assertEquals([res.status, res.headers.get('Cache-Control'), await res.json()], [500, 'no-store', { error: 'server_error' }]);
  }
});

Deno.test('without a site name nothing is signed and the buttons are hidden, but old badges can be checked', async () => {
  const badge = await (await setup().get(ID)).text();
  for (const values of <Record<string, string>[]> [{ site_url: SITE }, { site_url: SITE, site_name: '  ' }]) {
    const get = withSettings(rows(values));
    assertEquals([(await get(ID)).status, (await get('issuer')).status], [503, 503]);
    assertEquals(await (await get('status')).json(), { available: false });
    assert(await verify(badge, get));
  }
  // Without an address there is nothing to call the keys either.
  const get = withSettings(rows({ site_name: 'The School' }));
  for (const path of [ID, 'issuer', 'keys']) assertEquals((await get(path)).status, 503);
  assertEquals(await (await get('status')).json(), { available: false });
});

Deno.test('the saved settings come first, and the secrets are used for what is not saved', async () => {
  const issuer = async (values: Record<string, string>) => {
    const get = withSettings(rows(values), { SITE_URL: 'https://secret.example/', SITE_NAME: 'Secret' });
    assertEquals(await (await get('status')).json(), { available: true });
    return decode((await (await get(ID)).text()).split('.')[1]).issuer;
  };
  assertEquals(await issuer({ site_url: `${SITE}/`, site_name: ' The School ' }), { id: `${SITE}/badges/issuer`, type: ['Profile'], name: 'The School', url: SITE });
  assertEquals(await issuer({}), { id: 'https://secret.example/badges/issuer', type: ['Profile'], name: 'Secret', url: 'https://secret.example' });
});
