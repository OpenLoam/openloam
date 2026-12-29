import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every page needs a title of its own (otherwise the previous page's stays) and a `<main>` for the skip link. */
const PAGES = join(__dirname, '..', 'pages');
const pages = readdirSync(PAGES).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'));

describe('pages', () => {
  it.each(pages)('%s has a title and <main>', (file) => {
    const source = readFileSync(join(PAGES, file), 'utf8');
    const count = (pattern: RegExp) => source.match(pattern)?.length ?? 0;
    // One header per view (loading, not found, the page itself), and each view needs both.
    const views = Math.max(1, count(/<Navbar \/>/g));
    expect(count(/<title>|<PageTitle /g)).toBeGreaterThanOrEqual(views);
    expect(count(/<main\b|<SystemPage\b/g)).toBeGreaterThanOrEqual(views);
  });
});
