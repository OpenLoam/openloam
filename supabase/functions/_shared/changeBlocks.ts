/**
 * A proposed change to the blocks of an existing page. The AI gets every block with its id and the settings it
 * may write, and sends the page back as a list: `{ id }` for a block that stays as it is, `{ id, …fields }` for one
 * where only those fields change, `{ type, … }` for a new one, and the ids it takes away in `remove`.
 *
 * What the AI sends is laid on top of the original, never the other way round. So a block that is not changed comes
 * back exactly as it was, unknown blocks and fields survive, and what the AI may not write is never read from its
 * answer: the films of existing blocks, whose words a quote is, pictures in a text, `pageContent` and campaign blocks.
 * It may move such a block, or remove it by name in `remove`; the admin is shown both. Something it was not shown
 * (blocks of a module that is off, quotes that are saved but not drawn) stays where it is.
 */
import { type BlockChecker, blockChecker, DRAFT_BLOCKS, DRAFT_SECTION, hasOwn, isObject, MAX_BLOCKS, MAX_PAGE_SIZE } from './draftBlocks.ts';
import { putBackKept, takeOutKept } from './keptHtml.ts';
import { BLOCK_MODULES, drawnItems } from './readableBlocks.ts';
import { readableHtml } from './readableHtml.ts';

type Obj = Record<string, unknown>;
interface Known { ref: string; raw: unknown; type: string; hidden: boolean }

/** The formats that the site's own editor reads. */
export const isChangeableDoc = (doc: unknown): doc is Obj & { blocks: unknown[] } => isObject(doc) && (doc.v === 1 || doc.v === 2) && Array.isArray(doc.blocks);

/** The blocks with what the AI calls them: their id, or their place when the id is missing or used twice. */
function known(doc: { blocks: unknown[] }, modulesOff: readonly string[]): Known[] {
  const ids = doc.blocks.map((b) => (isObject(b) && typeof b.id === 'string' && b.id.trim() ? b.id : null));
  return doc.blocks.map((raw, i) => {
    let ref = ids[i];
    if (ref === null || ids.indexOf(ref) !== i) { ref = `#${i + 1}`; while (ids.includes(ref)) ref += '#'; }
    const type = isObject(raw) && typeof raw.type === 'string' ? raw.type : 'unknown';
    return { ref, raw, type, hidden: hasOwn(BLOCK_MODULES, type) && modulesOff.includes(BLOCK_MODULES[type]) };
  });
}
const propsOf = (raw: unknown): Obj => (isObject(raw) && isObject(raw.props) ? raw.props : {});
/** The items of a list that the AI is shown, with their number in the saved list. */
const shownItems = (type: string, props: Obj, field: string) =>
  drawnItems(type, props, (Array.isArray(props[field]) ? props[field] as unknown[] : []).flatMap((v, item) => (isObject(v) ? [{ ...v, item } as Obj & { item: number }] : [])));

/** `modulesOff`: blocks of these modules are not shown to the key, as in readableBlocks. */
export function blocksToChange(doc: { blocks: unknown[] }, modulesOff: readonly string[]): Obj[] {
  return known(doc, modulesOff).filter((b) => !b.hidden).map(({ ref, raw, type }) => {
    if (!hasOwn(DRAFT_BLOCKS, type)) return { id: ref, type: type.slice(0, 40), note: 'Only a person can change this block. You can keep, move or remove it.' };
    const props = propsOf(raw);
    const out: Obj = { id: ref, type };
    for (const [name, field] of Object.entries(DRAFT_BLOCKS[type])) {
      const v = props[name];
      if (field.kind === 'items') {
        out[name] = shownItems(type, props, name).map((item) => ({
          item: item.item,
          ...Object.fromEntries(Object.entries(field.fields).filter(([k, f]) => f.kind !== 'image' && typeof item[k] === 'string' && item[k]).map(([k]) => [k, item[k]])),
          ...('image' in field.fields && item.image ? { hasImage: true } : {}),
          ...(type === 'quotes' && item.name ? { hasName: true } : {}),
        }));
      } else if (typeof v !== 'string' || !v.trim()) continue;
      else if (field.kind === 'video') out.hasFilm = true;
      else if (field.kind === 'image') out.hasImage = true;
      else if (field.kind === 'html') Object.assign(out, htmlToChange(name, v));
      else out[name] = v;
    }
    const variant = isObject(raw) && isObject(raw.variant) ? raw.variant : {};
    const section = Object.fromEntries(Object.keys(DRAFT_SECTION).filter((k) => typeof variant[k] === 'string').map((k) => [k, variant[k]]));
    return Object.keys(section).length ? { ...out, section } : out;
  });
}

/** A text with marks for what the AI may not write, and what stands behind each mark. */
export function htmlToChange(name: string, value: unknown): Obj {
  const { html, parts } = takeOutKept(value);
  return {
    [name]: readableHtml(html),
    ...(parts.length ? { kept: parts.map((p, i) => ({ mark: `[[kept:${i + 1}]]`, what: p.what === 'picture' ? 'picture' : 'film or other embedded content', ...(p.alt ? { alt: p.alt } : {}) })) } : {}),
  };
}
const KEPT_ERROR = 'each mark [[kept:n]] from the original must be there exactly once, in the text; only a person can take away what is behind it';
/**
 * The new text with the parts of the original put back. `clean` has been through cleanDraftHtml. The length counts with
 * those parts: the site reads a field that is over its limit as empty.
 */
export const htmlChanged = (clean: string, original: unknown, at: string, errors: string[], max: number): string => {
  const whole = putBackKept(clean, takeOutKept(original).parts);
  if (whole === null) errors.push(`${at}: ${KEPT_ERROR}`);
  else if (whole.length > Math.max(max, typeof original === 'string' ? original.length : 0)) {
    errors.push(`${at}: at most ${max} characters together with what is behind the marks, which takes ${whole.length - clean.length} more than the marks do; shorten the text`);
  }
  return whole ?? '';
};

/** One existing block with the fields that the AI changed. */
function changed(check: BlockChecker, raw: Obj, type: string, input: Obj, at: string): Obj {
  const fields = DRAFT_BLOCKS[type];
  const before = propsOf(raw);
  const props = { ...before };
  for (const [k, v] of Object.entries(input)) {
    if (['id', 'type', 'section'].includes(k)) continue;
    const where = `${at}.${k.slice(0, 40)}`;
    const f = hasOwn(fields, k) ? fields[k] : undefined;
    if (!f) { check.errors.push(`${where}: unknown field`); continue; }
    if (f.kind === 'video') { check.errors.push(`${where}: the film of an existing block is kept as it is; only a person can change it. A new block may have a film`); continue; }
    if (f.kind === 'html') { props[k] = htmlChanged(check.leaf(f, v, where) as string, before[k], where, check.errors, f.max); continue; }
    if (f.kind !== 'items') {
      props[k] = check.leaf(f, v, where);
      if (f.kind === 'image' && v !== '' && 'alt' in fields && !(typeof input.alt === 'string' && input.alt.trim())) check.errors.push(`${at}.alt: a new picture needs an alt text`);
      continue;
    }
    if (!Array.isArray(v)) { check.errors.push(`${where}: must be a list`); continue; }
    const saved = Array.isArray(before[k]) ? before[k] as unknown[] : [];
    const shown = shownItems(type, before, k).map((i) => i.item);
    const used = new Set<number>();
    const items = v.map((item, i) => {
      const here = `${where}[${i}]`;
      if (!isObject(item)) { check.errors.push(`${here}: must be an object`); return {}; }
      if (item.item === undefined) return check.fieldsOf(f.fields, item, here);
      const n = item.item as number;
      if (!shown.includes(n) || used.has(n)) { check.errors.push(`${here}.item: must be the number of an item in this block, once; leave it out for a new item`); return {}; }
      used.add(n);
      return { ...(saved[n] as Obj), ...check.fieldsOf(f.fields, item, here, ['item']) };
    });
    props[k] = [...items, ...saved.filter((_, i) => !shown.includes(i))];
    if ((props[k] as unknown[]).length > Math.max(f.max, saved.length)) check.errors.push(`${where}: must be a list of at most ${f.max}`);
  }
  const out: Obj = { ...raw, props };
  if (input.section !== undefined) {
    const section = check.section(type, input.section, at);
    // The whole look is replaced; what is not in the list above is unknown here and stays.
    const rest = Object.fromEntries(Object.entries(isObject(raw.variant) ? raw.variant : {}).filter(([k]) => !hasOwn(DRAFT_SECTION, k)));
    const variant = { ...rest, ...section };
    delete out.variant;
    if (Object.keys(variant).length) out.variant = variant;
  }
  return out;
}

export interface ChangedBlocks { doc: Obj; errors: string[]; removed: string[] }

export function changeBlocks(doc: Obj & { blocks: unknown[] }, input: unknown, remove: unknown, modulesOff: readonly string[], mediaPrefix: string): ChangedBlocks {
  const check = blockChecker(mediaPrefix);
  const { errors } = check;
  const result = (blocks: unknown[] = []): ChangedBlocks => ({ doc: { ...doc, blocks }, errors: errors.slice(0, 20), removed: [...check.removed] });
  const all = known(doc, modulesOff);
  const byRef = new Map(all.filter((b) => !b.hidden).map((b) => [b.ref, b]));
  if (!Array.isArray(input) || !input.length) { errors.push('blocks: must be a list with every block of the page'); return result(); }
  const gone = new Set<string>();
  if (remove !== undefined && !Array.isArray(remove)) errors.push('remove: must be a list of ids');
  for (const id of Array.isArray(remove) ? remove : []) {
    if (typeof id === 'string' && byRef.has(id)) gone.add(id);
    else errors.push(`remove: there is no block with the id ${JSON.stringify(id)?.slice(0, 40)}`);
  }

  const placed = new Set<string>();
  const blocks: { ref: string | null; block: unknown }[] = input.map((entry, i) => {
    const at = `blocks[${i}]`;
    if (!isObject(entry) || entry.id === undefined) return { ref: null, block: check.newBlock(entry, at) };
    const b = typeof entry.id === 'string' ? byRef.get(entry.id) : undefined;
    if (!b) { errors.push(`${at}.id: there is no block with this id; leave it out for a new block`); return { ref: null, block: {} }; }
    if (placed.has(b.ref) || gone.has(b.ref)) errors.push(`${at}.id: the block ${b.ref} is ${gone.has(b.ref) ? 'also in remove' : 'already in the list'}`);
    placed.add(b.ref);
    if (entry.type !== undefined && entry.type !== b.type) errors.push(`${at}.type: the block ${b.ref} is of the type ${b.type.slice(0, 40)}; remove it and add a new one instead`);
    if (Object.keys(entry).every((k) => k === 'id' || k === 'type')) return { ref: b.ref, block: b.raw };
    if (!hasOwn(DRAFT_BLOCKS, b.type)) { errors.push(`${at}: only a person can change this block; send only its id to keep it`); return { ref: b.ref, block: b.raw }; }
    return { ref: b.ref, block: changed(check, b.raw as Obj, b.type, entry, at) };
  });
  const missing = [...byRef.keys()].filter((ref) => !placed.has(ref) && !gone.has(ref));
  if (missing.length) errors.push(`blocks: these blocks are missing: ${missing.slice(0, 20).join(', ')}. Put { "id": … } in the list to keep a block, or its id in remove`);

  // What the key was not shown goes back in after the block it followed.
  all.forEach((b, i) => {
    if (!b.hidden) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at === -1; j--) at = blocks.findIndex((x) => x.ref === all[j].ref);
    blocks.splice(at + 1, 0, { ref: b.ref, block: b.raw });
  });
  if (blocks.length > Math.max(MAX_BLOCKS, all.length)) errors.push(`blocks: at most ${MAX_BLOCKS} blocks`);
  const size = (v: unknown) => JSON.stringify(v).length;
  if (!errors.length && size(blocks.map((b) => b.block)) > Math.max(MAX_PAGE_SIZE, size(doc.blocks))) errors.push(`blocks: the page is too large, at most ${MAX_PAGE_SIZE} characters`);
  return result(blocks.map((b) => b.block));
}
