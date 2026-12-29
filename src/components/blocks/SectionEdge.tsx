import { EDGE_FILL_CLASS, EDGE_HEIGHT, EDGE_PATHS, type SectionStyle } from '@/lib/blocks/sectionStyle';

/**
 * The shaped upper edge of a section, in the section's own colour. It lies above the section and
 * overlaps it by one pixel, so that no line shows between them at any zoom. Decorative only.
 */
export function SectionEdge({ edge, background }: { edge: Exclude<SectionStyle['edge'], 'none'>; background: SectionStyle['background'] }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-edge={edge}
      viewBox="0 0 1000 80"
      preserveAspectRatio="none"
      className="pointer-events-none absolute left-0 block w-full"
      style={{ bottom: 'calc(100% - 1px)', height: EDGE_HEIGHT }}
    >
      {background === 'dark' && <path d={EDGE_PATHS[edge]} className="fill-background" />}
      <path d={EDGE_PATHS[edge]} className={EDGE_FILL_CLASS[background]} />
    </svg>
  );
}
