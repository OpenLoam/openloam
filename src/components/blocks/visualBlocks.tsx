import { useMemo } from 'react';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { bannerLayers } from '@/lib/blocks/banner';
import { bannerHasText } from '@/lib/blocks/emptiness';
import { isHttpUrl } from '@/lib/blocks/defs';
import { ActionLink, type BlockRenderProps } from './blocks';

/* ─── Image banner ─── */
export type ImageBannerProps = {
  image: string; alt: string; heading: string; text: string; buttonLabel: string; buttonHref: string;
  layout: 'center' | 'left' | 'box'; height: 'small' | 'medium' | 'large';
};
const BANNER_HEIGHT: Record<ImageBannerProps['height'], string> = {
  small: 'min-h-[16rem]', medium: 'min-h-[24rem]', large: 'min-h-[34rem]',
};
/** `left`: the text ends before the layer starts to fade (BANNER_LAYER.side.fadeFrom, checked in the test). */
const BANNER_TEXT: Record<ImageBannerProps['layout'], string> = {
  center: 'mx-auto max-w-2xl text-center',
  left: 'max-w-xl md:max-w-[52%]',
  box: 'w-full max-w-md bg-card p-6 text-card-foreground card-shadow md:p-8',
};
export function ImageBannerBlock({ props, isFirst, roomBelow }: BlockRenderProps<ImageBannerProps>) {
  const { tokens } = useDesignTokens();
  const layers = useMemo(() => bannerLayers(tokens.hero.overlayColor ?? tokens.colors.primary), [tokens.hero.overlayColor, tokens.colors.primary]);
  const { layout } = props;
  const image = isHttpUrl(props.image) ? props.image : '';
  const hasText = bannerHasText(props);
  if (!image && !hasText) return null;
  const box = layout === 'box';
  return (
    <section
      className={`relative isolate flex overflow-hidden text-white ${BANNER_HEIGHT[props.height]} ${box ? 'items-end' : 'items-center'}`}
      style={{ background: layers.base }}
    >
      {image && (
        <img src={image} alt={props.alt} loading={isFirst ? 'eager' : 'lazy'} className="absolute inset-0 -z-10 h-full w-full object-cover" />
      )}
      {image && !box && (
        <div aria-hidden="true" className={`absolute inset-0 -z-10 ${layout === 'left' ? 'md:hidden' : ''}`} style={{ background: layers.even }} />
      )}
      {image && layout === 'left' && (
        <div aria-hidden="true" className="absolute inset-0 -z-10 hidden md:block" style={{ background: layers.side }} />
      )}
      {hasText && (
        <div className="mx-auto w-full max-w-6xl px-4 pt-10" style={{ paddingBottom: roomBelow ? `calc(2.5rem + ${roomBelow})` : '2.5rem' }}>
          <div className={`break-words ${BANNER_TEXT[layout]}`} style={box ? { borderRadius: 'var(--radius)' } : undefined}>
            {props.heading.trim() && (
              <h2 className={`font-display font-bold ${box ? 'text-2xl' : 'text-3xl md:text-4xl'}`}>{props.heading}</h2>
            )}
            {props.text.trim() && <p className={`mt-3 whitespace-pre-line ${box ? '' : 'text-lg'}`}>{props.text}</p>}
            {props.buttonLabel.trim() && (
              <ActionLink label={props.buttonLabel} href={props.buttonHref} tone={box ? 'light' : 'dark'} className="mt-6" />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
