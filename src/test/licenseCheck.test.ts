import { describe, expect, it } from 'vitest';
import {
  ALLOWED_LICENSES,
  findLicenseProblems,
  isExpressionAllowed,
  licenseOf,
  packageName,
} from '../../scripts/ci/license-lib.mjs';

const allowed = ALLOWED_LICENSES;

describe('isExpressionAllowed', () => {
  it('accepts simple allowed licenses', () => {
    expect(isExpressionAllowed('MIT', allowed)).toBe(true);
    expect(isExpressionAllowed('Apache-2.0', allowed)).toBe(true);
  });

  it('refuses licenses that are not compatible with AGPL-3.0', () => {
    expect(isExpressionAllowed('GPL-2.0-only', allowed)).toBe(false);
    expect(isExpressionAllowed('CC-BY-NC-4.0', allowed)).toBe(false);
    expect(isExpressionAllowed('SSPL-1.0', allowed)).toBe(false);
    expect(isExpressionAllowed('UNLICENSED', allowed)).toBe(false);
  });

  it('OR needs only one accepted alternative', () => {
    expect(isExpressionAllowed('(MPL-2.0 OR Apache-2.0)', allowed)).toBe(true);
    expect(isExpressionAllowed('GPL-2.0-only OR MIT', allowed)).toBe(true);
    expect(isExpressionAllowed('GPL-2.0-only OR SSPL-1.0', allowed)).toBe(false);
  });

  it('AND requires all parts to be accepted', () => {
    expect(isExpressionAllowed('MIT AND ISC', allowed)).toBe(true);
    expect(isExpressionAllowed('(BSD-2-Clause AND MIT)', allowed)).toBe(true);
    expect(isExpressionAllowed('MIT AND GPL-2.0-only', allowed)).toBe(false);
  });

  it('AND binds tighter than OR', () => {
    expect(isExpressionAllowed('GPL-2.0-only AND SSPL-1.0 OR MIT', allowed)).toBe(true);
    expect(isExpressionAllowed('MIT OR GPL-2.0-only AND SSPL-1.0', allowed)).toBe(true);
    expect(isExpressionAllowed('(MIT OR GPL-2.0-only) AND SSPL-1.0', allowed)).toBe(false);
  });

  it('WITH is accepted only with a known exception', () => {
    expect(isExpressionAllowed('(Apache-2.0 WITH LLVM-exception)', allowed)).toBe(true);
    expect(isExpressionAllowed('Apache-2.0 WITH Commons-Clause', allowed)).toBe(false);
  });

  it('interprets the older "+" notation as "-or-later"', () => {
    expect(isExpressionAllowed('LGPL-2.1+', allowed)).toBe(true);
    expect(isExpressionAllowed('GPL-2.0+', allowed)).toBe(false);
  });

  it('refuses broken syntax', () => {
    expect(isExpressionAllowed('', allowed)).toBe(false);
    expect(isExpressionAllowed('(MIT', allowed)).toBe(false);
    expect(isExpressionAllowed('MIT OR', allowed)).toBe(false);
    expect(isExpressionAllowed('MIT ISC', allowed)).toBe(false);
  });
});

describe('licenseOf and packageName', () => {
  it('reads string, object and list', () => {
    expect(licenseOf({ license: 'MIT' })).toBe('MIT');
    expect(licenseOf({ license: { type: 'ISC' } })).toBe('ISC');
    expect(licenseOf({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] })).toBe('(MIT OR Apache-2.0)');
    expect(licenseOf({})).toBeNull();
  });

  it('picks the name from nested paths', () => {
    expect(packageName('node_modules/react')).toBe('react');
    expect(packageName('node_modules/a/node_modules/@scope/b')).toBe('@scope/b');
  });
});

describe('findLicenseProblems', () => {
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'openloam', license: 'AGPL-3.0-only' },
      'node_modules/ok': { version: '1.0.0', license: 'MIT' },
      'node_modules/gpl2': { version: '2.0.0', license: 'GPL-2.0-only' },
      'node_modules/nolicense': { version: '0.1.0' },
      'node_modules/caniuse-lite': { version: '1.0.0', license: 'CC-BY-4.0', dev: true },
      'node_modules/data-prod': { version: '1.0.0', license: 'CC-BY-4.0' },
      'node_modules/linked': { link: true },
    },
  };

  it('reports disallowed and missing licenses, not the root or links', () => {
    const names = findLicenseProblems(lock, {}).map((p) => `${p.name}:${p.reason}`);
    expect(names).toEqual(['gpl2:not_allowed', 'nolicense:missing', 'data-prod:not_allowed']);
  });

  it('accepts dev-only licenses only for development dependencies', () => {
    const problems = findLicenseProblems(lock, {});
    expect(problems.some((p) => p.name === 'caniuse-lite')).toBe(false);
    expect(problems.some((p) => p.name === 'data-prod')).toBe(true);
  });

  it('skips packages with exceptions', () => {
    const names = findLicenseProblems(lock, { gpl2: 'granskad' }).map((p) => p.name);
    expect(names).not.toContain('gpl2');
  });
});
