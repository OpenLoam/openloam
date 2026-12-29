import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  changedSections,
  findOneSided,
  findUndecided,
  parseSections,
  sectionName,
  warningCommand,
} from '../../scripts/ci/claude-md-lib.mjs';

const doc = (sections: Record<string, string>) =>
  Object.entries(sections).map(([heading, text]) => `${heading}\n${text}\n`).join('\n');

describe('sections', () => {
  it('matches headings without their trailing parentheses', () => {
    expect(sectionName('### Tax profile (v2, layer 1)')).toBe('Tax profile');
    expect(sectionName('### Block pages (`pages`)')).toBe('Block pages');
    expect(sectionName('## Vercel API (`/api/`) (old)')).toBe('Vercel API');
    expect(sectionName('### Backend — Supabase')).toBe('Backend — Supabase');
  });

  it('ends a section at the next heading of any level and ignores # in code blocks', () => {
    const sections = parseSections('# Top\nintro\n## A\none\n```bash\n# not a heading\n```\n### B\ntwo\n');
    expect([...sections.keys()]).toEqual(['Top', 'A', 'B']);
    expect(sections.get('A')).toEqual({ line: 3, text: 'one\n```bash\n# not a heading\n```' });
  });

  it('finds changed, added and removed sections but not changed spacing or issue numbers in headings', () => {
    const before = doc({ '## Same (#1)': 'text', '## Changed': 'old', '## Removed': 'x' });
    const after = doc({ '## Same (#2)': 'text  \n\n', '## Changed': 'new', '## Added': 'y' });
    expect(changedSections(before, after)).toEqual(['Changed', 'Removed', 'Added']);
  });
});

describe('findOneSided', () => {
  const base = doc({ '# Doc': '', '## A': 'a', '## B': 'b', '## Backup': 'c' });
  const run = (privateAfter: string, publicAfter: string, options = {}) =>
    findOneSided({ private: { before: base, after: privateAfter }, public: { before: base, after: publicAfter } }, options);

  it('reports the file, the section and the line when only one file changed', () => {
    const changed = base.replace('## B\nb', '## B\nb2');
    expect(run(changed, base)).toEqual([{ changedIn: 'private', name: 'B', otherName: 'B', line: 7 }]);
    expect(run(base, changed)).toEqual([{ changedIn: 'public', name: 'B', otherName: 'B', line: 7 }]);
  });

  it('is silent when both changed, whatever the texts say, and when nothing changed', () => {
    expect(run(base.replace('\na\n', '\none\n'), base.replace('\na\n', '\ntwo\n'))).toEqual([]);
    expect(run(base, base)).toEqual([]);
  });

  it('never warns about a private section', () => {
    expect(run(base.replace('\nc\n', '\nc2\n'), base)).toEqual([]);
  });

  it('reports a section added or removed in one file only, but not when that brings the files in step', () => {
    const without = base.replace('## B\nb\n', '');
    const compare = (privateBefore: string, privateAfter: string, publicText: string) => findOneSided(
      { private: { before: privateBefore, after: privateAfter }, public: { before: publicText, after: publicText } },
    );
    expect(compare(without, base, without)).toMatchObject([{ changedIn: 'private', name: 'B' }]);
    expect(compare(base, without, base)).toMatchObject([{ changedIn: 'private', name: 'B', line: 1 }]);
    expect(compare(without, base, base)).toEqual([]);
    expect(compare(base, without, without)).toEqual([]);
  });

  it('follows a renamed heading in both directions', () => {
    const publicBase = base.replace('## A', '## Alpha');
    const compare = (privateAfter: string, publicAfter: string) => findOneSided(
      { private: { before: base, after: privateAfter }, public: { before: publicBase, after: publicAfter } },
      { renamed: { A: 'Alpha' } },
    );
    const privateChanged = base.replace('\na\n', '\na2\n');
    const publicChanged = publicBase.replace('\na\n', '\na2\n');
    expect(compare(privateChanged, publicChanged)).toEqual([]);
    expect(compare(privateChanged, publicBase)).toMatchObject([{ changedIn: 'private', name: 'A', otherName: 'Alpha' }]);
    expect(compare(base, publicChanged)).toMatchObject([{ changedIn: 'public', name: 'Alpha', otherName: 'A' }]);
  });
});

describe('findUndecided', () => {
  const options = { privateOnly: ['Backup'], renamed: { A: 'Alpha' } };

  it('accepts sections that are mapped, renamed or listed as private', () => {
    expect(findUndecided('## A\n## B\n## Backup\n', '## Alpha\n## B\n', options))
      .toEqual({ missingInPublic: [], missingInPrivate: [], staleEntries: [] });
  });

  it('reports a new section in either file, a private section made public and stale entries', () => {
    expect(findUndecided('## B\n## New\n## Backup\n', '## B\n## Backup\n## Extra\n', options))
      .toEqual({ missingInPublic: ['New'], missingInPrivate: ['Backup', 'Extra'], staleEntries: ['A'] });
  });
});

it('escapes text from the files in annotations', () => {
  expect(warningCommand({ file: 'a,b:c', line: 2, title: 't', message: '100%\n::error::x' }))
    .toBe('::warning file=a%2Cb%3Ac,line=2,title=t::100%25%0A::error::x');
});

// The published repository has one CLAUDE.md and nothing to compare it with.
const root = resolve(__dirname, '../..');
const publicFile = resolve(root, 'docs/CLAUDE.public.md');

describe.skipIf(!existsSync(publicFile))('the two versions in this repository', () => {
  // A new section in CLAUDE.md: write it in docs/CLAUDE.public.md too, or add it to PRIVATE_ONLY
  // (or RENAMED) in scripts/ci/claude-md-lib.mjs.
  it('have a decision for every section', () => {
    expect(findUndecided(readFileSync(resolve(root, 'CLAUDE.md'), 'utf8'), readFileSync(publicFile, 'utf8')))
      .toEqual({ missingInPublic: [], missingInPrivate: [], staleEntries: [] });
  });
});
