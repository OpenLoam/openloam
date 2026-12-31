import { readFileSync } from 'node:fs';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

// Written by scripts/pages.mjs, which `npm run dev` and `npm run build` run first.
const { helpRedirects } = JSON.parse(readFileSync(new URL('./src/generated.json', import.meta.url), 'utf8'));

export default defineConfig({
  site: 'https://openloam.org',
  redirects: helpRedirects,
  integrations: [
    starlight({
      title: 'OpenLoam',
      description: 'A website, online courses, services and a community in one place that you run yourself. Free and open source.',
      logo: { light: './src/assets/generated/openloam-logo-color.svg', dark: './src/assets/generated/openloam-logo-dark.svg', replacesTitle: true },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/OpenLoam/openloam' }],
      customCss: ['./src/styles/site.css'],
      // The front page, Get started, Support and the admin help are translated; other pages are shown in English with a note.
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        sv: { label: 'Svenska' },
        de: { label: 'Deutsch' },
        es: { label: 'Español' },
        fr: { label: 'Français' },
      },
      sidebar: [
        {
          label: 'Start here',
          translations: { sv: 'Börja här', de: 'Erste Schritte', es: 'Empieza aquí', fr: 'Pour commencer' },
          items: ['get-started', 'self-hosting', 'support'],
        },
        {
          label: 'Help for admins',
          translations: { sv: 'Hjälp för admin', de: 'Hilfe für Admins', es: 'Ayuda para administradores', fr: 'Aide pour les admins' },
          items: [{ autogenerate: { directory: 'help' } }],
        },
        {
          label: 'Releases',
          translations: { sv: 'Versioner', de: 'Versionen', es: 'Versiones', fr: 'Versions' },
          items: ['changelog', 'releasing'],
        },
      ],
    }),
  ],
});
