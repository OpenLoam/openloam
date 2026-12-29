import { useTranslation } from 'react-i18next';

/** First on every page: takes the keyboard past the menu, to the page's `<main>`. Shown when it has the focus. */
export function SkipLink() {
  const { t } = useTranslation('common');
  return (
    <a
      href="#main"
      onClick={(e) => {
        e.preventDefault();
        const main = document.querySelector('main');
        if (!main) return;
        main.tabIndex = -1;
        main.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[110] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-ring"
    >
      {t('skipToContent')}
    </a>
  );
}
