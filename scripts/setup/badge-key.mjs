#!/usr/bin/env node
// Makes the signing key for Open Badges and writes it to a file only you can read. The key is never
// shown, and the file must be outside the repository. What to do with the file: docs/self-hosting.md.
//
//   node scripts/setup/badge-key.mjs --out ~/badge-key.env
//   node scripts/setup/badge-key.mjs --out ~/badge-key.env --rotate https://your-site.example
//
// --rotate reads the public keys that the site publishes now and keeps them, so that badges already
// downloaded can still be checked. Leave it out after a leaked key: then the old badges stop verifying.

import { generateKeyPairSync } from 'node:crypto';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'Usage: node scripts/setup/badge-key.mjs --out <file outside the repository> [--rotate https://your-site]';

export function parseArgs(argv) {
  const out = { out: null, rotate: null };
  for (let i = 0; i < argv.length; i += 2) {
    const name = /^--(out|rotate)$/.exec(argv[i])?.[1];
    const value = argv[i + 1];
    if (!name || !value || value.startsWith('--')) throw new Error(USAGE);
    out[name] = value;
  }
  if (!out.out) throw new Error(USAGE);
  if (out.rotate && !/^https:\/\/[^/?#\s]+\/?$/.test(out.rotate)) throw new Error('--rotate takes the address of the site: https://your-site');
  return out;
}

export function isInside(dir, path) {
  const rel = relative(dir, path);
  return rel === '' || (!/^\.\.(\/|\\|$)/.test(rel) && !isAbsolute(rel));
}

/** The published keys as the value of OPEN_BADGES_OLD_PUBLIC_KEYS. Only the public members are kept. */
export function oldKeysValue(jwks) {
  const keys = (Array.isArray(jwks?.keys) ? jwks.keys : []).filter((k) => k?.kty === 'RSA' && k.n && k.e).map(({ kty, n, e }) => ({ kty, n, e }));
  if (keys.length === 0) throw new Error('The site publishes no keys. Leave out --rotate if badges have never been switched on.');
  return Buffer.from(JSON.stringify({ keys })).toString('base64');
}

/** `published` = the site's key set when rotating, otherwise null. */
export function buildKeyFile(published) {
  const old = published ? `OPEN_BADGES_OLD_PUBLIC_KEYS=${oldKeysValue(published)}\n` : '';
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  });
  return `OPEN_BADGES_PRIVATE_KEY=${privateKey.toString('base64')}\n${old}`;
}

/** The real path of the file, or an error when it would end up in `repo` or any other git repository. */
export function safeTarget(file, repo) {
  const wanted = resolve(file.replace(/^~(?=\/)/, homedir()));
  // `native` also gives the real letter case, which macOS and Windows ignore; links are followed.
  const dir = realpathSync.native(dirname(wanted));
  const path = join(dir, basename(wanted));
  if (isInside(realpathSync.native(repo), path)) throw new Error('The file must be outside the repository, so that the key is never committed.');
  // Another checkout or a worktree of the same repository (.git is a file there).
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) throw new Error(`The file must be outside every git repository, but ${d} is one.`);
    if (dirname(d) === d) return path;
  }
}

/** Only for the owner, and never over an existing file, which might hold the key in use. */
export function writePrivate(path, text) {
  writeFileSync(path, text, { mode: 0o600, flag: 'wx' });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const path = safeTarget(args.out, resolve(dirname(fileURLToPath(import.meta.url)), '../..'));

  let published = null;
  if (args.rotate) {
    const res = await fetch(`${args.rotate.replace(/\/$/, '')}/badges/keys`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`The site answered ${res.status} for its public keys. Nothing was written.`);
    published = await res.json();
  }
  writePrivate(path, buildKeyFile(published));
  console.log(`Wrote ${path} (only you can read it).
Set the values in the file as edge function variables, check <your site>/badges/keys and delete the file.
See "Open Badges" in docs/self-hosting.md.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
