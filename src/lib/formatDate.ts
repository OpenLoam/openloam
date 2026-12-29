import { languageLocale, type AppLanguage as Language } from '@/lib/languages';

/** BCP 47 locale for toLocale*String calls that need their own format options. */
export function localeFor(lang: Language): string {
  return languageLocale(lang);
}

export function formatDate(d: Date, lang: Language): string {
  return d.toLocaleDateString(languageLocale(lang), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatDateShort(d: Date, lang: Language): string {
  return d.toLocaleDateString(languageLocale(lang), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTime(d: Date, lang: Language): string {
  return d.toLocaleTimeString(languageLocale(lang), {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCurrency(cents: number, currency: string, lang: Language): string {
  return (cents / 100).toLocaleString(languageLocale(lang)) + '\u00a0' + currency;
}
