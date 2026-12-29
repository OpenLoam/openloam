import { z } from 'zod';
import { BLOCK_DEFS, type BlockDef, type BlockIssue } from './defs';
import { SECTION_KEYS, SECTION_OPTIONS, upgradeV1Props, upgradeV1Variant } from './blockDefaults';
import type { SectionVariant } from './sectionStyle';
import { cleanLessonHtml } from '@/lib/courseExport/sanitize';

/**
 * The format of `pages.blocks`: a versioned tree.
 *
 *   { v: 2, blocks: [{ id, type, props, variant?, children? }] }
 *
 * `variant` holds only the section properties the block adjusts, and design fields can be
 * 'standard'. Format 2 is read literally. In format 1 every field was always filled in,
 * so the built-in values are read as "Standard".
 *
 * Only layout blocks (`container` in the def) may have children, and at most two levels:
 * page → layout block → content block. The parser is crash-safe: unknown type,
 * disallowed children and trees that are too deep are skipped with a warning, and fields with
 * the wrong type get their default value.
 */
/** The version that is written. Version 1 is upgraded when it is read, and stored as 2 when the page is saved. */
export const BLOCKS_VERSION = 2;
const READABLE_VERSIONS: readonly unknown[] = [1, 2];
export const MAX_DEPTH = 2;

export type Block = {
  id: string;
  type: string;
  props: Record<string, unknown>;
  variant?: SectionVariant;
  children?: Block[];
};

export type BlocksDoc = { v: typeof BLOCKS_VERSION; blocks: Block[] };

export type ParseWarning = { code: string; blockId?: string; type?: string; detail?: string };

export const EMPTY_DOC: BlocksDoc = { v: BLOCKS_VERSION, blocks: [] };

export function newBlockId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  const raw = c?.randomUUID ? c.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `b${raw.slice(0, 10)}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Parses a list item by item: what is not an object is dropped, a bad field gets its default, and the other
 * items are untouched. Too many items are kept; the checks report them.
 */
function parseItems(schema: z.ZodObject<z.ZodRawShape>, list: unknown[], warn: () => void): Record<string, unknown>[] {
  let bad = false;
  const items = list.filter((item) => { if (!isObj(item)) bad = true; return isObj(item); }).map((item) => {
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(schema.shape) as [string, z.ZodTypeAny][]) {
      const r = field.safeParse((item as Record<string, unknown>)[key]);
      if (!r.success) bad = true;
      out[key] = r.success ? r.data : field.parse(undefined);
    }
    return out;
  });
  if (bad) warn();
  return items;
}

/** Parses props field by field: wrong type ⇒ the field's default value and a warning. */
function parseProps(def: BlockDef, raw: unknown, warn: (detail: string, code?: string) => void): Record<string, unknown> {
  const input = isObj(raw) ? raw : {};
  const whole = def.schema.safeParse(input);
  if (whole.success) return whole.data;
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(def.schema.shape) as [string, z.ZodTypeAny][]) {
    const r = field.safeParse(input[key]);
    if (r.success) out[key] = r.data;
    else if (def.items?.[key] && Array.isArray(input[key])) out[key] = parseItems(def.items[key], input[key] as unknown[], () => warn(key, 'invalidItem'));
    else {
      out[key] = field.safeParse(undefined).success ? field.parse(undefined) : undefined;
      warn(key);
    }
  }
  return out;
}

/** Keeps valid fields only. A missing field is left out (= Standard), an invalid one too, with a warning. */
function parseVariant(raw: unknown, warn: () => void): SectionVariant | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) { warn(); return undefined; }
  const out: Record<string, unknown> = {};
  let invalid = false;
  for (const key of SECTION_KEYS) {
    if (raw[key] === undefined) continue;
    if ((SECTION_OPTIONS[key] as readonly unknown[]).includes(raw[key])) out[key] = raw[key];
    else invalid = true;
  }
  if (invalid) warn();
  return Object.keys(out).length ? out as SectionVariant : undefined;
}

export function parseBlocksDoc(
  raw: unknown,
  defs: Record<string, BlockDef> = BLOCK_DEFS,
): { doc: BlocksDoc; warnings: ParseWarning[] } {
  const warnings: ParseWarning[] = [];
  let input = raw;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return { doc: EMPTY_DOC, warnings: [{ code: 'invalidJson' }] };
    }
  }
  if (input == null) return { doc: EMPTY_DOC, warnings };
  if (!isObj(input) || !Array.isArray(input.blocks)) return { doc: EMPTY_DOC, warnings: [{ code: 'invalidDoc' }] };
  if (!READABLE_VERSIONS.includes(input.v)) {
    return { doc: EMPTY_DOC, warnings: [{ code: 'unknownVersion', detail: String(input.v) }] };
  }

  const isV1 = input.v === 1;
  const seen = new Set<string>();

  const parseList = (list: unknown[], depth: number, parent?: BlockDef): Block[] => {
    const out: Block[] = [];
    for (const item of list) {
      if (!isObj(item) || typeof item.type !== 'string') {
        warnings.push({ code: 'invalidBlock' });
        continue;
      }
      const type = item.type;
      let id = typeof item.id === 'string' && item.id.trim() ? item.id : '';
      const def = defs[type];
      if (!def) {
        warnings.push({ code: 'unknownType', blockId: id || undefined, type });
        continue;
      }
      if (parent?.container && !parent.container.allow.includes(type)) {
        warnings.push({ code: 'childNotAllowed', blockId: id || undefined, type });
        continue;
      }
      if (!id || seen.has(id)) {
        if (id) warnings.push({ code: 'duplicateId', blockId: id, type });
        id = newBlockId();
      }
      seen.add(id);

      const block: Block = {
        id,
        type,
        props: parseProps(def, item.props, (detail, code = 'invalidField') => warnings.push({ code, blockId: id, type, detail })),
      };
      let variant = parseVariant(item.variant, () => warnings.push({ code: 'invalidVariant', blockId: id, type }));
      if (isV1) {
        block.props = upgradeV1Props(type, block.props);
        variant = upgradeV1Variant(variant);
      }
      if (variant) block.variant = variant;

      if (Array.isArray(item.children) && item.children.length > 0) {
        if (!def.container) {
          warnings.push({ code: 'childrenIgnored', blockId: id, type });
        } else if (depth + 1 > MAX_DEPTH) {
          warnings.push({ code: 'tooDeep', blockId: id, type });
        } else {
          let children = parseList(item.children, depth + 1, def);
          const max = def.container.max;
          if (max !== undefined && children.length > max) {
            warnings.push({ code: 'tooManyChildren', blockId: id, type });
            children = children.slice(0, max);
          }
          block.children = children;
        }
      } else if (def.container) {
        block.children = [];
      }
      out.push(block);
    }
    return out;
  };

  return { doc: { v: BLOCKS_VERSION, blocks: parseList(input.blocks, 1) }, warnings };
}

/** Walks the tree in reading order (parent before children). */
export function walkBlocks(blocks: Block[], fn: (block: Block, depth: number, parent?: Block) => void, depth = 1, parent?: Block): void {
  for (const b of blocks) {
    fn(b, depth, parent);
    if (b.children?.length) walkBlocks(b.children, fn, depth + 1, b);
  }
}

/** The addresses of the films on the page (fields of the kind `url`), in reading order. */
export function blockFilms(blocks: Block[]): string[] {
  const films: string[] = [];
  walkBlocks(blocks, (b) => {
    for (const f of BLOCK_DEFS[b.type]?.fields ?? []) {
      const address = f.kind === 'url' ? b.props[f.name] : null;
      if (typeof address === 'string' && address.trim()) films.push(address);
    }
  });
  return films;
}

/** Maps the tree to a new tree (for sanitising etc.). */
export function mapBlocks(blocks: Block[], fn: (block: Block) => Block): Block[] {
  return blocks.map((b) => {
    const next = fn(b);
    return next.children ? { ...next, children: mapBlocks(next.children, fn) } : next;
  });
}

export function createBlock(type: string, defs: Record<string, BlockDef> = BLOCK_DEFS): Block {
  const def = defs[type];
  if (!def) throw new Error(`Unknown block type: ${type}`);
  const block: Block = { id: newBlockId(), type, props: def.schema.parse({}) };
  if (def.container) block.children = [];
  return block;
}

/** Copy with new ids (for "Duplicate"). */
export function cloneBlock(block: Block): Block {
  return {
    ...structuredClone(block),
    id: newBlockId(),
    children: block.children?.map(cloneBlock),
  };
}

/**
 * Sanitises all HTML from the RichTextEditor (fields of type `richtext`) with
 * the same rules as imported lessons (`cleanLessonHtml`). Runs when
 * the page is saved and when it is displayed.
 */
export function sanitizeBlocksDoc(doc: BlocksDoc, defs: Record<string, BlockDef> = BLOCK_DEFS): BlocksDoc {
  return {
    v: BLOCKS_VERSION,
    blocks: mapBlocks(doc.blocks, (b) => {
      const def = defs[b.type];
      if (!def) return b;
      const props = { ...b.props };
      for (const f of def.fields) {
        if (f.kind === 'richtext' && typeof props[f.name] === 'string') {
          props[f.name] = cleanLessonHtml(props[f.name] as string) ?? '';
        }
      }
      return { ...b, props };
    }),
  };
}

export type PageIssue = BlockIssue & { blockId: string; type: string };

/**
 * All problems on the page in reading order: the blocks' own checks, fields that do not
 * pass the schema, and checks across the whole page (more than one hero ⇒ several h1).
 * Problems with `severity: 'error'` block publishing.
 */
export type IssueContext = {
  /** The page is a system page with its own content (see `SYSTEM_PAGES[...].native`). */
  native?: boolean;
  /** The page is a campaign page (the campaign blocks have data to show). */
  campaign?: boolean;
};

export function collectIssues(doc: BlocksDoc, defs: Record<string, BlockDef> = BLOCK_DEFS, ctx: IssueContext = {}): PageIssue[] {
  const issues: PageIssue[] = [];
  let heroes = 0;
  let contents = 0;
  walkBlocks(doc.blocks, (b) => {
    if (b.type === 'pageContent') {
      contents += 1;
      if (!ctx.native) issues.push({ blockId: b.id, type: b.type, code: 'pageContentUnused', severity: 'warning' });
      else if (contents === 2) issues.push({ blockId: b.id, type: b.type, code: 'pageContentDuplicate', severity: 'warning' });
    }
    const def = defs[b.type];
    if (!def) return;
    if (def.campaignOnly && !ctx.campaign) {
      issues.push({ blockId: b.id, type: b.type, code: 'campaignBlockUnused', severity: 'warning' });
    }
    if (!def.schema.safeParse(b.props).success) {
      issues.push({ blockId: b.id, type: b.type, code: 'invalidFields', severity: 'error' });
    }
    for (const i of def.checks?.(b.props) ?? []) issues.push({ ...i, blockId: b.id, type: b.type });
    if ((b.type === 'hero' || b.type === 'campaignHero') && ++heroes === 2) {
      issues.push({ blockId: b.id, type: b.type, code: 'multipleHeroes', severity: 'warning' });
    }
  });
  if (ctx.native && contents === 0) issues.push({ blockId: '', type: 'pageContent', code: 'pageContentMissing', severity: 'warning' });
  return issues;
}

export function hasBlockingIssues(issues: PageIssue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}
