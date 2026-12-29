import { createContext } from 'react';
import type { Campaign } from '@/hooks/useCampaign';
import { localized } from '@/lib/contentTranslations';
import type { AppLanguage } from '@/lib/languages';

/** The campaign that the campaign blocks show (set by CampaignPage and the editor preview). */
export const CampaignContext = createContext<Campaign | null>(null);

/** The campaign's texts in the visitor's language (English and then the base text as fallback). */
export function localizedCampaign(campaign: Campaign, language: AppLanguage) {
  return {
    title: localized(campaign, 'title', language),
    description: localized(campaign, 'description', language) || null,
    body: localized(campaign, 'body', language) || null,
    freebieTitle: localized(campaign, 'freebie_title', language) || null,
    freebieDesc: localized(campaign, 'freebie_description', language) || null,
  };
}
