// The edge functions' Deno tests assume that all language packs are present. A new installation has none, so
// every place that runs them must generate all packs first and the site's own choice afterwards.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../..');
const DIR = join(ROOT, '.github/workflows');
const ALL = 'lang.mjs generate --all\n';
const OWN = 'lang.mjs generate\n';
const TESTS = 'deno test --allow-env supabase/functions/\n';

describe('the Deno tests run with all language packs', () => {
  const workflows = readdirSync(DIR).filter((f) => f.endsWith('.yml')).filter((f) => readFileSync(join(DIR, f), 'utf8').includes(TESTS));

  it('finds the workflows', () => expect(workflows).toContain('release-deploy.yml'));

  it.each(workflows)('%s', (file) => {
    const text = readFileSync(join(DIR, file), 'utf8');
    const tests = text.indexOf(TESTS);
    expect(text.indexOf(ALL)).toBeGreaterThan(-1);
    expect(text.indexOf(ALL)).toBeLessThan(tests);
    expect(text.indexOf(OWN, tests)).toBeGreaterThan(tests);
    expect(text).not.toMatch(/functions deploy[\s\S]*lang\.mjs generate\n/);
  });

  it.each(['README.md', 'CONTRIBUTING.md', 'docs/security-process.md', '.github/PULL_REQUEST_TEMPLATE.md'])('%s names the command that does it', (file) => {
    const text = readFileSync(join(ROOT, file), 'utf8');
    expect(text).toContain('npm run test:edge');
    expect(text).not.toContain('deno test');
  });
});
