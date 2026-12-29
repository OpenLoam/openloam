import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { instructorPageTargets } from '../../scripts/health/lib.mjs';

const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

describe('the accessibility check of the instructor pages', () => {
  it('audits the list and the first page when a page is turned on', async () => {
    expect(await instructorPageTargets('https://db.test', 'k', answer([{ slug: 'otto' }, { slug: 'ina' }]))).toEqual([
      { key: '/utbildare', path: '/utbildare' }, { key: '/utbildare/:slug', path: '/utbildare/ina' },
    ]);
  });

  it('leaves them out while they are a 404, or cannot be read', async () => {
    expect(await instructorPageTargets('https://db.test', 'k', answer([]))).toEqual([]);
    expect(await instructorPageTargets('https://db.test', 'k', answer({ code: 'PGRST202' }, 404))).toEqual([]);
    expect(await instructorPageTargets('https://db.test', 'k', async () => { throw new Error('offline'); })).toEqual([]);
  });

  it('is part of the script', () => {
    expect(readFileSync('scripts/health/axe-check.mjs', 'utf8')).toContain('...await instructorPageTargets(url, key)');
  });
});
