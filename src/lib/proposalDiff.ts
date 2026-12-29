import { BLOCK_DEFS, conditionsOf } from '@/lib/blocks/defs';
import { shownQuotes } from '@/lib/blocks/emptiness';
import { SECTION_KEYS } from '@/lib/blocks/blockDefaults';
import { blockFilms, parseBlocksDoc, type Block } from '@/lib/blocks/parse';
import { sameJson } from '@/lib/undoHistory';

/**
 * What an AI proposal would change, for the person who decides. Everything that differs must show here, also
 * what is not visible in a text: where a link goes, which picture it is, and that a film has been moved or taken away.
 */
export interface DiffLine { kind: 'same' | 'added' | 'removed'; text: string }

/** Line by line. The common start and end go first, so that only what is in between is compared. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const line = (kind: DiffLine['kind']) => (text: string): DiffLine => ({ kind, text });
  const middle: DiffLine[] = [];
  if (x.length * y.length > 1_000_000) middle.push(...x.map(line('removed')), ...y.map(line('added')));
  else {
    // The longest common sequence of lines, from the end.
    const n = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) n[i][j] = x[i] === y[j] ? n[i + 1][j + 1] + 1 : Math.max(n[i + 1][j], n[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push(line('same')(x[i])); i++; j++; }
      else if (i < x.length && (j === y.length || n[i + 1][j] >= n[i][j + 1])) middle.push(line('removed')(x[i++]));
      else middle.push(line('added')(y[j++]));
    }
  }
  return [...a.slice(0, start).map(line('same')), ...middle, ...a.slice(a.length - end).map(line('same'))];
}

const BREAKS = new Set('ADDRESS ARTICLE BLOCKQUOTE BR DIV DL FIGCAPTION FIGURE H1 H2 H3 H4 H5 H6 HR LI OL P PRE SECTION TABLE TR UL'.split(' '));

/** A text as lines, with the address of every link, picture and embed written out. */
export function htmlLines(html: unknown): string {
  if (typeof html !== 'string') return '';
  // <template> is inert: nothing runs or loads.
  const template = document.createElement('template');
  template.innerHTML = html;
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { out += node.textContent!.replace(/\s+/g, ' '); return; }
    if (!(node instanceof Element)) return;
    const name = node.tagName.toUpperCase();
    if (BREAKS.has(name)) out += '\n';
    if (name === 'IMG') out += `\n[${node.getAttribute('src') ?? ''} | ${node.getAttribute('alt') ?? ''}]\n`;
    else if (node.hasAttribute('data-html') || ['IFRAME', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED', 'SCRIPT', 'STYLE'].includes(name)) {
      out += `\n[<${name.toLowerCase()}> ${node.getAttribute('src') ?? node.querySelector('[src]')?.getAttribute('src') ?? ''}]\n`;
      return;
    }
    if (/^H[1-6]$/.test(name)) out += `${'#'.repeat(Number(name[1]))} `;
    if (name === 'LI') out += '- ';
    node.childNodes.forEach(walk);
    if (name === 'A') out += ` (${node.getAttribute('href') ?? ''})`;
    if (name === 'TD' || name === 'TH') out += ' | ';
    if (BREAKS.has(name)) out += '\n';
  };
  template.content.childNodes.forEach(walk);
  return out.split('\n').map((l) => l.trim()).filter((l) => l && l !== '-').join('\n');
}

const ownLook = (html: unknown) => (typeof html === 'string' ? (html.match(/\s(style|class|data-[a-z-]+)=/g) ?? []).length : 0);
/** Alignment, colours and the like that the new text no longer has. An assistant cannot write them. */
export const losesLook = (before: unknown, after: unknown): boolean => ownLook(after) < ownLook(before);

export interface FieldChange {
  /** The field's name in the block definition, or `section.<name>`. */
  name: string;
  kind: 'text' | 'html' | 'choice' | 'section';
  before: string;
  after: string;
  losesLook?: boolean;
}
export type BlockWarning = 'film' | 'people' | 'special' | 'quotedWords' | 'revealed';
export interface BlockChange {
  kind: 'added' | 'removed' | 'changed' | 'moved';
  /** null = a block that this version of the site does not know. */
  type: string | null;
  rawType: string;
  fields: FieldChange[];
  /** Also moved, when `kind` is 'changed'. */
  moved: boolean;
  warnings: BlockWarning[];
  /** What was saved in the block without being shown to visitors, and would be shown now. */
  revealed: string[];
}

type Raw = Record<string, unknown>;
interface Entry { id: string | null; rawType: string; block: Block | null; raw: unknown }
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

/** Each block as the editor reads it, so that a field that is missing counts the same as its standard value. */
function entries(doc: unknown): Entry[] {
  if (!isObject(doc) || !Array.isArray(doc.blocks)) return [];
  return doc.blocks.map((raw) => ({
    id: isObject(raw) && typeof raw.id === 'string' && raw.id ? raw.id : null,
    rawType: isObject(raw) && typeof raw.type === 'string' ? raw.type : '?',
    block: parseBlocksDoc({ v: doc.v, blocks: [raw] }).doc.blocks[0] ?? null,
    raw,
  }));
}
const withoutId = (e: Entry) => (e.block ? { ...e.block, id: '' } : isObject(e.raw) ? { ...e.raw, id: '' } : e.raw);

/** One line per item in a list. */
const itemLines = (value: unknown) => (Array.isArray(value) ? value : []).filter(isObject)
  .map((item) => Object.values(item).filter((v) => typeof v === 'string' && v).map((v) => String(v).replace(/\s*\n\s*/g, ' ')).join(' | ')).join('\n');
const quotedPeople = (b: Block | null) => (b?.type === 'quotes' && Array.isArray(b.props.items) ? b.props.items as Raw[] : []).filter((i) => i.name || i.role || i.image);

const filled = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const quoteLine = (q: Raw) => [q.text, q.name, q.role].filter(filled).map((v) => v.replace(/\s*\n\s*/g, ' ')).join(' | ');
const photoLine = (q: Raw) => (filled(q.image) ? [`[${q.image} | ${q.alt ?? ''}]`] : []);
/** The quotes, and the photo, that visitors see (QuotesBlock.tsx). */
function drawnQuotes({ props }: Block): string[] {
  if (props.source === 'reviews') return [];
  const quotes = shownQuotes((Array.isArray(props.items) ? props.items : []) as { text: string }[]) as Raw[];
  if (props.layout === 'cards') return quotes.map(quoteLine);
  return quotes.slice(0, 1).flatMap((q) => [quoteLine(q), ...(props.layout === 'photo' ? photoLine(q) : [])]);
}

/** Content that was saved but not shown, and that another setting (or a removed quote) brings out. */
function revealedBy(before: Block, after: Block): string[] {
  if (after.type === 'quotes') {
    const saved = (Array.isArray(before.props.items) ? before.props.items as Raw[] : []).flatMap((q) => [quoteLine(q), ...photoLine(q)]);
    const drawn = drawnQuotes(before);
    return drawnQuotes(after).filter((line) => saved.includes(line) && !drawn.includes(line));
  }
  const def = BLOCK_DEFS[after.type];
  const shows = (b: Block, field: string) => conditionsOf(def, field).every((c) => c.values.includes(String(b.props[c.field])));
  return def.fields.filter((f) => f.kind !== 'choice' && !shows(before, f.name) && shows(after, f.name) && sameJson(before.props[f.name], after.props[f.name]))
    .map((f) => after.props[f.name]).filter(filled);
}

function fieldChanges(before: Block | null, after: Block | null): FieldChange[] {
  const type = (after ?? before)!.type;
  const out: FieldChange[] = [];
  // Of a whole block only what is filled in.
  const untouched: Raw = before && after ? {} : BLOCK_DEFS[type]?.schema.parse({}) ?? {};
  for (const f of BLOCK_DEFS[type]?.fields ?? []) {
    const [x, y] = [before?.props[f.name], after?.props[f.name]];
    if (sameJson(x ?? '', y ?? '') || (!(before && after) && sameJson(x ?? y, untouched[f.name]))) continue;
    const kind = f.kind === 'richtext' ? 'html' : f.kind === 'choice' ? 'choice' : 'text';
    const show = (v: unknown) => (kind === 'html' ? htmlLines(v) : Array.isArray(v) ? itemLines(v) : v === undefined || v === null ? '' : String(v));
    out.push({ name: f.name, kind, before: show(x), after: show(y), ...(kind === 'html' && before && after && losesLook(x, y) ? { losesLook: true } : {}) });
  }
  for (const k of SECTION_KEYS) {
    const [x, y] = [before?.variant?.[k] ?? '', after?.variant?.[k] ?? ''];
    if (x !== y) out.push({ name: `section.${k}`, kind: 'section', before: x, after: y });
  }
  return out;
}

/** The blocks among `order` (places in the old page, in the new order) that have moved: all but the longest rising run. */
function movedPlaces(order: number[]): Set<number> {
  const best = order.map(() => 1);
  const from = order.map(() => -1);
  order.forEach((v, i) => { for (let j = 0; j < i; j++) if (order[j] < v && best[j] + 1 > best[i]) { best[i] = best[j] + 1; from[i] = j; } });
  const stay = new Set<number>();
  for (let i = best.indexOf(Math.max(0, ...best)); i >= 0; i = from[i]) stay.add(order[i]);
  return new Set(order.filter((v) => !stay.has(v)));
}

/** The changes in the order of the new page; a removed block where it was. */
export function diffBlocks(before: unknown, after: unknown): BlockChange[] {
  const old = entries(before);
  const next = entries(after);
  const match = new Map<number, number>();
  const taken = new Set<number>();
  const pair = (test: (o: Entry, n: Entry) => boolean) => next.forEach((n, i) => {
    if (match.has(i)) return;
    const j = old.findIndex((o, k) => !taken.has(k) && test(o, n));
    if (j >= 0) { match.set(i, j); taken.add(j); }
  });
  pair((o, n) => o.id !== null && o.id === n.id && o.rawType === n.rawType);
  pair((o, n) => sameJson(withoutId(o), withoutId(n)));
  const moved = movedPlaces([...match.keys()].sort((a, b) => a - b).map((i) => match.get(i)!));

  const describe = (e: Entry) => ({ type: e.block ? e.rawType : null, rawType: e.rawType });
  const out: BlockChange[] = [];
  let shownTo = 0;
  const removedUpTo = (place: number) => {
    for (; shownTo < place; shownTo++) {
      const o = old[shownTo];
      if (taken.has(shownTo)) continue;
      const warnings: BlockWarning[] = [];
      if (!o.block || o.rawType === 'pageContent') warnings.push('special');
      if (o.block && blockFilms([o.block]).length) warnings.push('film');
      if (quotedPeople(o.block).length) warnings.push('people');
      out.push({ kind: 'removed', ...describe(o), fields: o.block ? fieldChanges(o.block, null) : [], moved: false, warnings, revealed: [] });
    }
  };
  next.forEach((n, i) => {
    const j = match.get(i);
    if (j === undefined) {
      out.push({ kind: 'added', ...describe(n), fields: n.block ? fieldChanges(null, n.block) : [], moved: false, warnings: [], revealed: [] });
      return;
    }
    if (!moved.has(j)) removedUpTo(j);
    const o = old[j];
    const same = sameJson(withoutId(o), withoutId(n));
    if (same && !moved.has(j)) return;
    const was = quotedPeople(o.block);
    const people = quotedPeople(n.block);
    const warnings: BlockWarning[] = [];
    if (was.length > people.length) warnings.push('people');
    // Somebody's words have changed while the name stays.
    if (people.some((p) => !was.some((w) => w.text === p.text && w.name === p.name && w.role === p.role && w.image === p.image))) warnings.push('quotedWords');
    if (o.block && n.block && blockFilms([o.block]).length > blockFilms([n.block]).length) warnings.push('film');
    const revealed = o.block && n.block ? revealedBy(o.block, n.block) : [];
    if (revealed.length) warnings.push('revealed');
    out.push({ kind: same ? 'moved' : 'changed', ...describe(n), fields: o.block && n.block ? fieldChanges(o.block, n.block) : [], moved: moved.has(j), warnings, revealed });
  });
  removedUpTo(old.length);
  return out;
}

/** Films that the proposal has and the current version has not. */
export function newFilms(before: unknown, after: unknown): string[] {
  const films = (doc: unknown) => blockFilms(entries(doc).flatMap((e) => (e.block ? [e.block] : [])));
  const known = films(before);
  return films(after).filter((f) => !known.includes(f));
}
