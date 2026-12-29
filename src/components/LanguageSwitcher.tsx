import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { languageName } from '@/lib/languages';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';

/** The languages the site offers. Renders nothing when there is only one to choose. `showName`: the language's name on the button. */
export function LanguageSwitcher({ showName = false }: { showName?: boolean }) {
  const { language, setLanguage } = useLanguage();
  const { enabled } = useLanguages();
  const { t } = useTranslation('common');
  if (enabled.length < 2) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5 text-sm px-2"
          aria-label={t('languageSwitcher', { name: languageName(language), code: language.toUpperCase() })}
        >
          <Globe className="w-4 h-4" aria-hidden="true" />
          {showName ? <span>{languageName(language)}</span> : <span className="hidden sm:inline">{language.toUpperCase()}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[120px]">
        {enabled.map((code) => (
          <DropdownMenuItem
            key={code}
            onClick={() => setLanguage(code)}
            className="flex items-center justify-between"
          >
            {languageName(code)}
            {language === code && <span className="text-primary">✓</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
