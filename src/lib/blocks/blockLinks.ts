import { BLOCK_DEFS } from './defs';
import type { Block } from './parse';

/** The addresses that a block's texts link to. */
function htmlLinks(html: string): string[] {
  if (!/<a\s/i.test(html)) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') ?? '');
}

/** A button without a text is not drawn: `ctaHref` counts only when `ctaLabel`, if there is one, is filled in. */
function isShown(props: Record<string, unknown>, name: string): boolean {
  const label = props[name.replace(/Href$/, 'Label').replace(/^href$/, 'label')];
  return typeof label !== 'string' || label.trim() !== '';
}

/** The values of link fields, by name (`href`, `ctaHref` …), also in lists of items. */
function fieldLinks(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(fieldLinks);
  if (!value || typeof value !== 'object') return [];
  const props = value as Record<string, unknown>;
  return Object.entries(props).flatMap(([name, v]) => {
    if (typeof v !== 'string') return fieldLinks(v);
    return /href$/i.test(name) && v.trim() && isShown(props, name) ? [v] : [];
  });
}

/** Every link in a block, for the check of links to the site's own pages. */
export function blockLinks(block: Block): string[] {
  const texts = (BLOCK_DEFS[block.type]?.fields ?? []).filter((f) => f.kind === 'richtext').map((f) => block.props[f.name]);
  return [
    ...fieldLinks(block.props),
    ...texts.flatMap((html) => (typeof html === 'string' ? htmlLinks(html) : [])),
    ...(block.children ?? []).flatMap(blockLinks),
  ];
}
