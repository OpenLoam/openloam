import type React from 'react';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useModules } from '@/hooks/useModules';
import type { Block } from '@/lib/blocks/parse';
import { isEmptyBlock } from '@/lib/blocks/emptiness';
import { resolveBlockProps, resolveSectionStyle } from '@/lib/blocks/blockDefaults';
import { EDGE_HEIGHT, sectionPresentation, toneOf, type EdgeRoom, type Tone } from '@/lib/blocks/sectionStyle';
import { BLOCK_REGISTRY } from './registry';
import { SectionEdge } from './SectionEdge';
import { BlockPageContext } from './context';
import type { AppLanguage } from '@/lib/languages';

/** Blocks whose content is not in their fields: whether they draw nothing is not known until it is fetched. */
const mayBeEmpty = ({ type, props }: Block) => {
  const ui = BLOCK_REGISTRY[type];
  return !!ui.module || !!ui.campaignOnly || type === 'video' || (type === 'quotes' && props.source === 'reviews');
};

/**
 * Renders a block tree. Recursive already now, so that layout blocks (columns) can
 * be added without rewriting the renderer. The block should already have gone through
 * `parseBlocksDoc`; an unknown type is still not rendered (no crash). Dynamic blocks
 * for a disabled module are not rendered, and a section whose blocks render
 * nothing (e.g. an empty list) is hidden.
 */
export function BlockRenderer({ blocks, nested = false, parentTone, preview = false, nativeContent, lang }: {
  blocks: Block[];
  nested?: boolean;
  parentTone?: Tone;
  /** In the editor preview there is no header to pull the hero up under. */
  preview?: boolean;
  /** The page's language (the editor's preview), passed to blocks that render text themselves. */
  lang?: AppLanguage;
  /** The system page's own content, shown where the `pageContent` block sits. */
  nativeContent?: React.ReactNode;
}) {
  const { tokens } = useDesignTokens();
  const { isEnabled } = useModules();
  const headerTransparent = !preview && tokens.header.style === 'transparent';

  // Section edges are drawn on top of the section before, which therefore needs room for them.
  const shown = blocks.filter((b) => {
    const ui = BLOCK_REGISTRY[b.type];
    return ui && (!ui.module || isEnabled(ui.module)) && !isEmptyBlock(b.type, b.props, { preview, hasNativeContent: !!nativeContent });
  });
  const styleOf = (b: Block) => (nested || BLOCK_REGISTRY[b.type].sectionStyle === false ? null : resolveSectionStyle(b.variant, tokens));
  const roomFor = (block: Block): EdgeRoom | undefined => {
    const at = shown.indexOf(block);
    if (at < 0) return undefined;
    for (let i = at + 1; i < shown.length; i += 1) {
      const next = styleOf(shown[i]);
      if (next && next.edge !== 'none') return i === at + 1 && next.background !== styleOf(block)?.background ? 'add' : 'atLeast';
      if (!mayBeEmpty(shown[i])) return undefined;
    }
    return undefined;
  };

  const rendered = (
    <>
      {blocks.map((block, index) => {
        const ui = BLOCK_REGISTRY[block.type];
        if (!ui) return null;
        if (ui.module && !isEnabled(ui.module)) return null;
        const { Render } = ui;
        // "Standard" ⇒ the theme's central defaults, so the blocks only see real values.
        const props = resolveBlockProps(block.type, block.props, tokens);
        const isFirst = !nested && index === 0;
        const kids = (tone: Tone) => (block.children?.length
          ? <BlockRenderer blocks={block.children} nested parentTone={tone} preview={preview} lang={lang} />
          : null);

        // Hero (and children in a layout block) render without their own section.
        if (ui.sectionStyle === false || nested) {
          // They draw their own background, so they add the room for an edge below inside it themselves.
          const roomBelow = roomFor(block) ? EDGE_HEIGHT : undefined;
          return (
            <div key={block.id} data-block={block.type}>
              <Render props={props} tone={parentTone ?? 'light'} isFirst={isFirst} headerTransparent={headerTransparent} roomBelow={roomBelow} />
              {kids(parentTone ?? 'light')}
            </div>
          );
        }

        const style = resolveSectionStyle(block.variant, tokens);
        const tone = toneOf(style);
        const p = sectionPresentation(style, roomFor(block));
        // Nothing above the first section to draw an edge on.
        const edge = block === shown[0] ? 'none' : style.edge;
        return (
          <section
            key={block.id}
            data-block={block.type}
            className={`${edge === 'none' ? '' : 'relative '}${p.outerClass} [&:has(>div:empty)]:hidden`}
            style={p.outerStyle}
          >
            {edge !== 'none' && <SectionEdge edge={edge} background={style.background} />}
            <div className={p.innerClass}>
              <Render props={props} tone={tone} isFirst={isFirst} headerTransparent={headerTransparent} />
              {kids(tone)}
            </div>
          </section>
        );
      })}
    </>
  );

  // The top level sets the context (preview, the system page's content) for the blocks.
  return nested ? rendered : (
    <BlockPageContext.Provider value={{ preview, nativeContent, lang }}>{rendered}</BlockPageContext.Provider>
  );
}
