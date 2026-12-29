import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Link as LinkIcon } from 'lucide-react';
import { campaignPath } from '@/lib/blocks/paths';
import { useLanguages } from '@/hooks/useLanguages';
import { languageName, type AppLanguage } from '@/lib/languages';

/**
 * Copies the campaign's address in one of the site's languages (Admin → Campaigns). The address decides the language
 * the reader gets, so the sender picks the one that suits the audience.
 */
export function CampaignLinkButtons({ name, slug }: { name: string; slug: string }) {
  const { t } = useTranslation('kampanj');
  const { enabled } = useLanguages();

  const copy = async (lang: AppLanguage) => {
    const url = `${window.location.origin}${campaignPath(slug, lang)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('admin.addressCopied', { url }));
    } catch {
      toast.error(t('admin.addressCopyFailed'));
    }
  };

  const button = (lang: AppLanguage, label: string) => (
    <button
      key={lang}
      type="button"
      onClick={() => copy(lang)}
      title={label}
      aria-label={label}
      className="inline-flex items-center gap-1 min-h-6 px-1.5 rounded text-xs text-gray-600 hover:bg-gray-100"
    >
      <LinkIcon className="w-3 h-3" aria-hidden="true" />{lang.toUpperCase()}
    </button>
  );

  return (
    <div className="flex flex-wrap gap-1 mt-1 -ml-1.5">
      {enabled.map((lang) => button(lang, t('admin.copyAddressIn', { name, language: languageName(lang), code: lang.toUpperCase() })))}
    </div>
  );
}
