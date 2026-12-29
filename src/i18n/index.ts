import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { detectInitialLanguage } from '@/lib/defaultLanguage';
import { FALLBACK_LANGUAGE, INSTALLED_CODES } from '@/lib/languages';

import { PACK_TEXTS } from './installedPacks.generated';

// Swedish legal texts are built in, whether or not the Swedish pack is installed. Those of a pack: ./legalTexts.ts.
import svIntegritet from './locales/sv/integritet.json';
import svTerms from './locales/sv/terms.json';
import svAccessibility from './locales/sv/accessibility.json';

// en. The `admin` namespace is loaded with admin and the editor: ./adminTexts.ts.
import enCommon from './locales/en/common.json';
import enNav from './locales/en/nav.json';
import enIndex from './locales/en/index.json';
import enKurser from './locales/en/kurser.json';
import enKurssida from './locales/en/kurssida.json';
import enLogin from './locales/en/login.json';
import enSignup from './locales/en/signup.json';
import enDashboard from './locales/en/dashboard.json';
import enAppkurs from './locales/en/appkurs.json';
import enLektion from './locales/en/lektion.json';
import enProfil from './locales/en/profil.json';
import enGlomdlosenord from './locales/en/glomdlosenord.json';
import enNyttlosenord from './locales/en/nyttlosenord.json';
import enAuthconfirm from './locales/en/authconfirm.json';
import enAvregistrering from './locales/en/avregistrering.json';
import enConfirmNewsletter from './locales/en/confirmnewsletter.json';
import enNotfound from './locales/en/notfound.json';
import enGemenskap from './locales/en/gemenskap.json';
import enIntegritet from './locales/en/integritet.json';
import enTerms from './locales/en/terms.json';
import enAccessibility from './locales/en/accessibility.json';
import enKampanj from './locales/en/kampanj.json';
import enTjanster from './locales/en/tjanster.json';
import enTjanstsida from './locales/en/tjanstsida.json';
import enBlogg from './locales/en/blogg.json';
import enCertificate from './locales/en/certificate.json';
import enContact from './locales/en/contact.json';
import enAbout from './locales/en/about.json';

// Language packs (language-packs/<code>, languages.json). A text a pack lacks is shown in English.
const LEGAL: Record<string, Record<string, object>> = {
  sv: { integritet: svIntegritet, terms: svTerms, accessibility: svAccessibility },
};
const packs = Object.fromEntries(
  Object.entries(PACK_TEXTS).map(([code, texts]) => [code, { ...texts, ...LEGAL[code] }]),
);

i18n
  .use(initReactI18next)
  .init({
    resources: {
      ...packs,
      en: {
        common: enCommon,
        nav: enNav,
        index: enIndex,
        kurser: enKurser,
        kurssida: enKurssida,
        login: enLogin,
        signup: enSignup,
        dashboard: enDashboard,
        appkurs: enAppkurs,
        lektion: enLektion,
        profil: enProfil,
        glomdlosenord: enGlomdlosenord,
        nyttlosenord: enNyttlosenord,
        authconfirm: enAuthconfirm,
        avregistrering: enAvregistrering,
        confirmnewsletter: enConfirmNewsletter,
        notfound: enNotfound,
        gemenskap: enGemenskap,
        integritet: enIntegritet,
        terms: enTerms,
        accessibility: enAccessibility,
        kampanj: enKampanj,
        tjanster: enTjanster,
        tjanstsida: enTjanstsida,
        blogg: enBlogg,
        certificate: enCertificate,
        contact: enContact,
        about: enAbout,
      },
    },
    // Start language: cookie, address, browser, cached default language, English (src/lib/defaultLanguage.ts).
    // LanguageProvider switches when the installation's default_language has been read.
    lng: detectInitialLanguage(),
    fallbackLng: FALLBACK_LANGUAGE,
    defaultNS: 'common',
    supportedLngs: [...INSTALLED_CODES],
    interpolation: { escapeValue: false },
  });

// <html lang> always follows the active language (screen readers, translation tools).
const syncHtmlLang = (lng: string) => {
  if (typeof document !== 'undefined') document.documentElement.lang = lng;
};
syncHtmlLang(i18n.language);
i18n.on('languageChanged', syncHtmlLang);

export default i18n;
