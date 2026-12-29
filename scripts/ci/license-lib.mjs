// Licence check of npm dependencies against AGPL-3.0-only.
// Reads only package-lock.json (lockfileVersion 3 has the licence per package), so
// the check needs no installation and no extra dependencies.
// CLI: scripts/ci/check-licenses.mjs. Test: src/test/licenseCheck.test.ts.

/**
 * SPDX ids that can be combined with AGPL-3.0-only in a distributed work.
 * Only add a licence after checking that it is compatible
 * (e.g. the FSF list "GPL-Compatible Free Software Licenses"). GPL-2.0-only and
 * licences with advertising or "non-commercial" clauses do not belong here.
 */
export const ALLOWED_LICENSES = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'OFL-1.1', // fonts (@fontsource)
  'Python-2.0', // argparse
  'Unlicense',
  'Zlib',
  'LGPL-2.1-or-later',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
]);

/** Exceptions (`WITH …`) that do not restrict the licence. */
export const ALLOWED_EXCEPTIONS = new Set(['LLVM-exception']);

/**
 * Licences accepted only for development dependencies (not distributed with
 * the site), e.g. data under CC-BY in caniuse-lite.
 */
export const DEV_ONLY_LICENSES = new Set(['CC-BY-4.0']);

/**
 * Individual packages reviewed by hand and accepted although the licence is not
 * recognised. Key = package name, value = justification (shown in the output).
 */
export const PACKAGE_EXCEPTIONS = {};

/** Splits an SPDX expression into tokens: id, AND, OR, WITH, parentheses. */
function tokenize(expr) {
  return expr.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').trim().split(/\s+/).filter(Boolean);
}

/**
 * Decides whether an SPDX expression is acceptable: for `OR` one accepted
 * alternative is enough, `AND` requires all. Unknown syntax ⇒ false (better a false alarm).
 */
export function isExpressionAllowed(expr, allowed) {
  const tokens = tokenize(expr);
  let pos = 0;

  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function primary() {
    const t = next();
    if (t === undefined) throw new Error('unexpected end');
    if (t === '(') {
      const v = orExpr();
      if (next() !== ')') throw new Error('missing )');
      return v;
    }
    if (t === ')' || t === 'AND' || t === 'OR' || t === 'WITH') throw new Error(`unexpected ${t}`);
    // The older notation "LGPL-2.1+" means "LGPL-2.1-or-later".
    const id = t.endsWith('+') ? `${t.slice(0, -1)}-or-later` : t;
    let ok = allowed.has(id);
    if (peek() === 'WITH') {
      next();
      const exception = next();
      if (exception === undefined) throw new Error('missing exception');
      ok = ok && ALLOWED_EXCEPTIONS.has(exception);
    }
    return ok;
  }

  function andExpr() {
    let v = primary();
    while (peek() === 'AND') {
      next();
      v = primary() && v;
    }
    return v;
  }

  function orExpr() {
    let v = andExpr();
    while (peek() === 'OR') {
      next();
      v = andExpr() || v;
    }
    return v;
  }

  try {
    const v = orExpr();
    return pos === tokens.length && v;
  } catch {
    return false;
  }
}

/** The licence from a package-lock entry (older packages may have an object or list). */
export function licenseOf(entry) {
  const lic = entry.license ?? entry.licenses;
  if (typeof lic === 'string') return lic;
  if (Array.isArray(lic)) {
    const ids = lic.map((l) => (typeof l === 'string' ? l : l?.type)).filter(Boolean);
    return ids.length ? `(${ids.join(' OR ')})` : null;
  }
  if (lic && typeof lic === 'object' && typeof lic.type === 'string') return lic.type;
  return null;
}

/** The package name from a key like `node_modules/a/node_modules/@b/c`. */
export function packageName(path) {
  const i = path.lastIndexOf('node_modules/');
  return i === -1 ? path : path.slice(i + 'node_modules/'.length);
}

/**
 * Walks a package-lock (v2/v3) and returns packages whose licence is not
 * accepted. `dev` = development dependency only.
 */
export function findLicenseProblems(lock, exceptions = PACKAGE_EXCEPTIONS) {
  const problems = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (path === '' || entry.link) continue; // the root (our own package) and workspaces
    const name = entry.name ?? packageName(path);
    if (Object.hasOwn(exceptions, name)) continue;
    const dev = entry.dev === true;
    const license = licenseOf(entry);
    if (!license) {
      problems.push({ name, version: entry.version, license: null, dev, reason: 'missing' });
      continue;
    }
    const allowed = dev ? new Set([...ALLOWED_LICENSES, ...DEV_ONLY_LICENSES]) : ALLOWED_LICENSES;
    if (!isExpressionAllowed(license, allowed)) {
      problems.push({ name, version: entry.version, license, dev, reason: 'not_allowed' });
    }
  }
  return problems;
}
