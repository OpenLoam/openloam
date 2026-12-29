import { useContext } from 'react';
import { EmbedGate } from '@/components/EmbedGate';
import { useTranslation } from 'react-i18next';
import {
  CampaignHero, CampaignCountdown, CampaignCoupon, CampaignOffers, CampaignFreebie,
} from '@/components/campaign/CampaignSections';
import { CampaignContext, localizedCampaign } from '@/components/campaign/campaignContext';
import { useLanguage } from '@/hooks/useLanguage';
import { toIframeSrc } from '@/lib/videoEmbed';
import { BlockPageContext } from './context';
import { SafeHtml, type BlockRenderProps } from './blocks';

/**
 * The campaign blocks. They show the campaign in `CampaignContext` with the same
 * components as the campaign's regular layout, so the payment and module guards
 * apply here too. Without a campaign (the block on another page) nothing is rendered; in the
 * editor preview a placeholder is shown instead.
 */

function Missing({ type }: { type: string }) {
  const { preview } = useContext(BlockPageContext);
  const { t } = useTranslation('admin');
  if (!preview) return null;
  return (
    <div className="border-2 border-dashed border-border rounded-xl p-6 text-center text-sm text-muted-foreground">
      {t(`pages.blocks.${type}`)} · {t('pages.issues.campaignBlockUnused')}
    </div>
  );
}

export function CampaignHeroBlock({ props, isFirst, roomBelow }: BlockRenderProps<{ title: string; subtitle: string }>) {
  const campaign = useContext(CampaignContext);
  if (!campaign) return <Missing type="campaignHero" />;
  return <CampaignHero campaign={campaign} title={props.title} subtitle={props.subtitle} headingLevel={isFirst ? 'h1' : 'h2'} roomBelow={roomBelow} />;
}

export function CampaignCountdownBlock() {
  const campaign = useContext(CampaignContext);
  if (!campaign) return <Missing type="campaignCountdown" />;
  return <CampaignCountdown campaign={campaign} />;
}

export function CampaignCouponBlock() {
  const campaign = useContext(CampaignContext);
  if (!campaign) return <Missing type="campaignCoupon" />;
  return <CampaignCoupon campaign={campaign} />;
}

/**
 * The campaign's video (Admin → Kampanjer → Video), read from the campaign instead
 * of a copy in a video block. Same interpretation of the link as the regular
 * layout (`toIframeSrc`); no video ⇒ the block renders nothing.
 */
export function CampaignVideoBlock({ props, tone }: BlockRenderProps<{ caption: string }>) {
  const campaign = useContext(CampaignContext);
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  if (!campaign) return <Missing type="campaignVideo" />;
  const src = toIframeSrc(campaign.video_url);
  if (!src) return null;
  const { title } = localizedCampaign(campaign, language);
  return (
    <figure>
      <div className="aspect-video w-full overflow-hidden bg-black" style={{ borderRadius: 'var(--radius)' }}>
        <EmbedGate src={src} title={title || t('video')}>
          <iframe
            src={src}
            title={title || t('video')}
            className="w-full h-full"
            loading="lazy"
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </EmbedGate>
      </div>
      {props.caption && <figcaption className={`mt-2 text-sm ${tone === 'dark' ? 'opacity-80' : 'text-muted-foreground'}`}>{props.caption}</figcaption>}
    </figure>
  );
}

/**
 * The campaign's body text, read from the campaign (Admin → Kampanjer) instead of
 * a copy in the block, so it does not drift apart from the campaign. Sanitised like
 * the text blocks; empty body text ⇒ the block renders nothing and the section is hidden.
 */
export function CampaignBodyBlock({ tone }: BlockRenderProps<Record<string, never>>) {
  const campaign = useContext(CampaignContext);
  const { language } = useLanguage();
  if (!campaign) return <Missing type="campaignBody" />;
  const { body } = localizedCampaign(campaign, language);
  return body ? <SafeHtml html={body} tone={tone} /> : null;
}

export function CampaignOffersBlock({ props }: BlockRenderProps<{ productsHeading: string; eventsHeading: string; postsHeading: string }>) {
  const campaign = useContext(CampaignContext);
  if (!campaign) return <Missing type="campaignOffers" />;
  return <CampaignOffers campaign={campaign} {...props} />;
}

export function CampaignFreebieBlock() {
  const campaign = useContext(CampaignContext);
  const { preview } = useContext(BlockPageContext);
  if (!campaign) return <Missing type="campaignFreebie" />;
  // In the editor preview the form cannot be submitted (no test leads).
  return <CampaignFreebie campaign={campaign} disabled={preview} />;
}
