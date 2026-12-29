import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fsx } from '../../scripts/setup/install-node.mjs';

// The run tests use a mock file API, so a method the real one lacks only shows up in a real
// installation (fsx.existsSync was missing in the "pages" step).
describe('install-node fsx', () => {
  it('has every file method that install-run.mjs and install-lib.mjs call', () => {
    const source = ['install-run.mjs', 'install-lib.mjs'].map((f) => readFileSync(`scripts/setup/${f}`, 'utf8')).join('\n');
    const used = [...new Set([...source.matchAll(/fsx\.(\w+)/g)].map((m) => m[1]))];
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) expect(typeof fsx[name], `fsx.${name}`).toBe('function');
  });
});
