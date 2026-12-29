import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { useLanguages } from '@/hooks/useLanguages';
import { languageName } from '@/lib/languages';

/**
 * Which language a blog tag belongs to, or all. Only languages the site offers. Not shown when that is just one, unless the tag already
 * belongs to a language, so that it can be changed back.
 */
export function TagLanguageSelect({ id, value, onChange, hideLabel = false }: {
  id: string; value: string | null; onChange: (lang: string | null) => void; hideLabel?: boolean;
}) {
  const { t } = useTranslation('admin');
  const { enabled: offered } = useLanguages();
  if (offered.length < 2 && !value) return null;
  // A language that is not offered stays as an option on the tags that have it.
  const options = value && !offered.includes(value) ? [...offered, value] : offered;
  const select = (
    <select
      id={id}
      aria-label={hideLabel ? t('blog.tagLanguage') : undefined}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      className={`flex h-9 rounded-md border border-input bg-background px-3 py-1 text-sm ${hideLabel ? '' : 'w-full'}`}
    >
      <option value="">{t('blog.tagAllLanguages')}</option>
      {options.map((code) => <option key={code} value={code} lang={code}>{languageName(code)}</option>)}
    </select>
  );
  if (hideLabel) return select;
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t('blog.tagLanguage')}</Label>
      {select}
      <p className="text-xs text-muted-foreground">{t('blog.tagLanguageHint')}</p>
    </div>
  );
}
