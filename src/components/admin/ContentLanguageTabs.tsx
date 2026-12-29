import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { useContentLanguages } from '@/hooks/useContentLanguages';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage, localized, readText, writeText, type Translations } from '@/lib/contentTranslations';
import { languageName } from '@/lib/languages';

/** One button per language. */
export function LanguageButtons({ languages, value, onChange, label, labelledBy }: {
  languages: readonly string[]; value: string; onChange: (code: string) => void; label?: string; labelledBy?: string;
}) {
  return (
    <div role="group" aria-label={label} aria-labelledby={labelledBy} className="inline-flex flex-wrap rounded-md border border-border overflow-hidden">
      {languages.map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          aria-pressed={value === code}
          onClick={() => onChange(code)}
          className={`px-3 py-1.5 text-sm font-medium transition-colors ${value === code ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {languageName(code)}
        </button>
      ))}
    </div>
  );
}

/** Chooses which language a content form is written in. Not shown on a site with one language. */
export function ContentLanguageTabs({ content }: { content: ReturnType<typeof useContentLanguages> }) {
  const { t } = useTranslation('admin');
  const { enabled, base, lang, setLang } = content;
  if (enabled.length < 2) return null;
  return (
    <div className="space-y-1.5">
      <LanguageButtons languages={enabled} value={lang} onChange={setLang} label={t('contentLanguages.label')} />
      <p className="text-xs text-muted-foreground">
        {t(enabled.includes('en') && base !== 'en' ? 'contentLanguages.hintEnglish' : 'contentLanguages.hint', { base: languageName(base) })}
      </p>
    </div>
  );
}

export type NamedContent = { name: string; name_en: string | null; translations?: Translations };

/** One name per language, for something that has only a name (category, tag). */
export function NameInEachLanguage<T extends NamedContent>({ id, value, onChange, onEnter }: {
  id: string; value: T; onChange: (value: T) => void; onEnter: () => void;
}) {
  const { t } = useTranslation('admin');
  const { enabled } = useLanguages();
  const base = baseLanguage(enabled);
  return (
    <div className="space-y-3">
      {enabled.map((code) => (
        <div key={code} className="space-y-1">
          <Label htmlFor={`${id}-${code}`}>{t('contentLanguages.name', { language: languageName(code) })}</Label>
          <Input
            id={`${id}-${code}`}
            lang={code}
            value={readText(value, 'name', code, enabled)}
            placeholder={code === base ? undefined : localized(value, 'name', code)}
            onChange={(e) => onChange(writeText(value, 'name', code, e.target.value, enabled))}
            onKeyDown={(e) => { if (e.key === 'Enter') onEnter(); }}
          />
        </div>
      ))}
    </div>
  );
}
