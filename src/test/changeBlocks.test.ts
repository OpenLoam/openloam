import { describe, expect, it } from 'vitest';
import { blocksToChange, changeBlocks, htmlToChange } from '../../supabase/functions/_shared/changeBlocks';
import { DRAFT_BLOCKS } from '../../supabase/functions/_shared/draftBlocks';
import systemPages from '../../scripts/setup/system-pages.json';
import { mediaPrefix } from '@/lib/courseExport/exporter';
import { cleanLessonHtml } from '@/lib/courseExport/sanitize';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import { diffBlocks } from '@/lib/proposalDiff';

// A proposed change from an AI (edge function) against the site's real pages and its own parser.
type Doc = { v: number; blocks: Record<string, unknown>[] };
const ids = (doc: Doc) => blocksToChange(doc, []).map((b) => ({ id: b.id }));

describe('proposed changes to the pages that a new site has', () => {
  it.each(systemPages.pages.map((p) => [`${p.system_key} (${p.lang})`, p.blocks as unknown as Doc]))('%s: unchanged comes back unchanged, and one new heading is the only difference', (_name, doc) => {
    const same = changeBlocks(doc, ids(doc), undefined, [], mediaPrefix());
    expect(same.errors).toEqual([]);
    expect(JSON.stringify(same.doc)).toBe(JSON.stringify(doc));
    expect(diffBlocks(doc, same.doc)).toEqual([]);

    const i = doc.blocks.findIndex((b) => 'heading' in (DRAFT_BLOCKS[b.type as string] ?? {}) || 'title' in (DRAFT_BLOCKS[b.type as string] ?? {}));
    if (i < 0) return;
    const field = 'heading' in DRAFT_BLOCKS[doc.blocks[i].type as string] ? 'heading' : 'title';
    const next = changeBlocks(doc, ids(doc).map((b, n) => (n === i ? { ...b, [field]: 'Changed' } : b)), undefined, [], mediaPrefix());
    expect(next.errors).toEqual([]);
    expect(parseBlocksDoc(next.doc).warnings).toEqual(parseBlocksDoc(doc).warnings);
    expect(diffBlocks(doc, next.doc)).toMatchObject([{ kind: 'changed', type: doc.blocks[i].type, warnings: [], fields: [{ name: field, after: 'Changed' }] }]);
  });

  it('what is put back into a text is not changed by the sanitiser more than it was before', () => {
    const original = `<p>a</p><div data-type="raw-html" data-html="${btoa(encodeURIComponent('<b>x</b>'))}"><b>x</b></div><img src="${mediaPrefix()}a.png" alt="A" style="width:50%">`;
    expect(cleanLessonHtml(original)).toContain('data-html');
    expect((htmlToChange('html', original).kept as unknown[]).length).toBe(2);
    const doc = { v: 2, blocks: [{ id: 't', type: 'text', props: { html: original } }] };
    const next = changeBlocks(doc, [{ id: 't', html: '<p>b</p>[[kept:1]][[kept:2]]' }], undefined, [], mediaPrefix());
    const html = (next.doc.blocks as { props: { html: string } }[])[0].props.html;
    expect(cleanLessonHtml(html)).toBe(cleanLessonHtml(original)!.replace('<p>a</p>', '<p>b</p>'));
  });
});
