import type React from 'react';
import {
  LayoutTemplate, Type, ImageIcon, MousePointerClick, HelpCircle, PlayCircle, ListChecks, Briefcase, BookOpen,
  Newspaper, CalendarDays, Puzzle, Megaphone, Timer, Ticket, ShoppingBag, Gift, FileText, Clapperboard, Scale, PanelTop, Images, Quote, type LucideIcon,
} from 'lucide-react';
import { BLOCK_DEFS, BLOCK_TYPES, type BlockDef } from '@/lib/blocks/defs';
import {
  HeroBlock, TextBlock, ImageTextBlock, CtaBlock, FaqBlock, VideoBlock, FeaturesBlock, type BlockRenderProps,
} from './blocks';
import { ServicesBlock, CoursesBlock, BlogPostsBlock, EventsBlock, PageContentBlock } from './dynamicBlocks';
import { ImageBannerBlock } from './visualBlocks';
import { GalleryBlock } from './GalleryBlock';
import { QuotesBlock } from './QuotesBlock';
import { LegalTextBlock } from './LegalTextBlock';
import {
  CampaignHeroBlock, CampaignCountdownBlock, CampaignCouponBlock, CampaignVideoBlock, CampaignBodyBlock, CampaignOffersBlock, CampaignFreebieBlock,
} from './campaignBlocks';

/**
 * The block registry: def (schema, defaults, fields, checks) from
 * `src/lib/blocks/defs.ts` + component and icon. Label: `pages.blocks.<type>`
 * in admin.json.
 */
export type BlockUi = BlockDef & {
  icon: LucideIcon;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Render: React.ComponentType<BlockRenderProps<any>>;
};

const UI: Record<string, { icon: LucideIcon; Render: BlockUi['Render'] }> = {
  hero: { icon: LayoutTemplate, Render: HeroBlock },
  text: { icon: Type, Render: TextBlock },
  imageText: { icon: ImageIcon, Render: ImageTextBlock },
  imageBanner: { icon: PanelTop, Render: ImageBannerBlock },
  gallery: { icon: Images, Render: GalleryBlock },
  quotes: { icon: Quote, Render: QuotesBlock },
  cta: { icon: MousePointerClick, Render: CtaBlock },
  faq: { icon: HelpCircle, Render: FaqBlock },
  video: { icon: PlayCircle, Render: VideoBlock },
  features: { icon: ListChecks, Render: FeaturesBlock },
  services: { icon: Briefcase, Render: ServicesBlock },
  courses: { icon: BookOpen, Render: CoursesBlock },
  blogPosts: { icon: Newspaper, Render: BlogPostsBlock },
  events: { icon: CalendarDays, Render: EventsBlock },
  legalText: { icon: Scale, Render: LegalTextBlock },
  pageContent: { icon: Puzzle, Render: PageContentBlock },
  campaignHero: { icon: Megaphone, Render: CampaignHeroBlock },
  campaignCountdown: { icon: Timer, Render: CampaignCountdownBlock },
  campaignCoupon: { icon: Ticket, Render: CampaignCouponBlock },
  campaignVideo: { icon: Clapperboard, Render: CampaignVideoBlock },
  campaignBody: { icon: FileText, Render: CampaignBodyBlock },
  campaignOffers: { icon: ShoppingBag, Render: CampaignOffersBlock },
  campaignFreebie: { icon: Gift, Render: CampaignFreebieBlock },
};

export const BLOCK_REGISTRY: Record<string, BlockUi> = Object.fromEntries(
  BLOCK_TYPES.map((type) => [type, { ...BLOCK_DEFS[type], ...UI[type] }]),
);
