import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The release routine (docs/releasing.md): the version in package.json must always have a
// heading in CHANGELOG.md, and there must be an Unreleased section to write in.
const ROOT = join(__dirname, '../..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version?: string };
const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
const headings = changelog.split('\n').filter((l) => l.startsWith('## '));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('CHANGELOG.md', () => {
  it('package.json has a semver version', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });

  it('has a heading for the version in package.json', () => {
    const re = new RegExp(`^## \\[${escape(pkg.version ?? '')}\\]( - (\\d{4}-\\d{2}-\\d{2}|TBD))?$`);
    expect(headings.some((h) => re.test(h))).toBe(true);
  });

  it('starts with ## [Unreleased]', () => {
    expect(headings[0]).toBe('## [Unreleased]');
  });

  it('has unique version headings', () => {
    expect(new Set(headings).size).toBe(headings.length);
  });
});
