// The ONLY place in src/ that reads import.meta.env (enforced by the ESLint rule
// no-restricted-syntax in eslint.config.js). Everything else imports
// `siteConfig` from here, so that the configuration can later be switched to
// run time (per host name) in a single place.
//
// Vite replaces `import.meta.env.VITE_X` statically at build time only when it is written
// literally - so never read variables dynamically (env[name]).
// The Supabase values are getters (read when used, not when the module loads)
// so that vi.stubEnv in tests keeps working.
export const siteConfig = {
  name:         import.meta.env.VITE_SITE_NAME     || 'My Coaching Platform',
  tagline:      import.meta.env.VITE_SITE_TAGLINE  || '',
  domain:       import.meta.env.VITE_SITE_DOMAIN   || 'example.com',
  url:          import.meta.env.VITE_SITE_URL      || 'https://example.com',
  contactEmail: import.meta.env.VITE_CONTACT_EMAIL || 'hello@example.com',
  owner: {
    name:    import.meta.env.VITE_OWNER_NAME    || 'Your Name',
    /** Without the placeholder default: empty when VITE_OWNER_NAME is unset. */
    nameRaw: import.meta.env.VITE_OWNER_NAME    || '',
    phone:   import.meta.env.VITE_OWNER_PHONE   || '',
    orgNr:   import.meta.env.VITE_OWNER_ORG_NR  || '',
    address: import.meta.env.VITE_OWNER_ADDRESS || '',
  },
  discordBotName: import.meta.env.VITE_DISCORD_BOT_NAME || 'community-bot',
  // Integrations: empty string = not configured (see src/lib/integrations.ts).
  discord: {
    guildId:    import.meta.env.VITE_DISCORD_GUILD_ID    || '',
    inviteUrl:  import.meta.env.VITE_DISCORD_INVITE_URL  || '',
    channelUrl: import.meta.env.VITE_DISCORD_CHANNEL_URL || '',
  },
  cal: {
    embedUrl: import.meta.env.VITE_CAL_EMBED_URL || 'https://app.cal.com/embed/embed.js',
    origin:   import.meta.env.VITE_CAL_ORIGIN    || 'https://app.cal.com',
  },
  turnstileSiteKey: import.meta.env.VITE_TURNSTILE_SITE_KEY || '',
  gaId:             import.meta.env.VITE_GA_ID              || '',
  // Empty = no logo: a wordmark with the site name is shown (SiteLogo).
  logoUrl:    import.meta.env.VITE_LOGO_URL     || '',
  bookingUrl: import.meta.env.VITE_BOOKING_URL  || '',
  // Help pages and support in admin. Empty = no "?" and no support link, respectively.
  helpBaseUrl:  import.meta.env.VITE_HELP_BASE_URL  || '',
  supportEmail: import.meta.env.VITE_SUPPORT_EMAIL  || '',
  // '||' (not '??'): an empty VITE_SOURCE_URL must give the default, not an empty link.
  // The addition under section 7(b) in LICENSE requires the notice, so it cannot be turned off with a variable.
  showPoweredBy: true as boolean,
  // Demo mode: only exactly 'true' turns on the banner and noindex. Without the variable nothing changes.
  demoMode: import.meta.env.VITE_DEMO_MODE === 'true',
  // The build's default language: static <html lang> and the starting language before the first fetch
  // of admin_settings.default_language. Parsed by src/lib/defaultLanguage.ts (only sv/en).
  defaultLanguage: import.meta.env.VITE_DEFAULT_LANGUAGE || '',
  sourceUrl:  import.meta.env.VITE_SOURCE_URL   || 'https://github.com/openloam/openloam',
  ogImageUrl: import.meta.env.VITE_OG_IMAGE_URL || '',
  supabase: {
    get url(): string { return import.meta.env.VITE_SUPABASE_URL; },
    get anonKey(): string { return import.meta.env.VITE_SUPABASE_ANON_KEY; },
  },
  social: {
    instagram: import.meta.env.VITE_SOCIAL_INSTAGRAM || '',
    facebook:  import.meta.env.VITE_SOCIAL_FACEBOOK  || '',
    linkedin:  import.meta.env.VITE_SOCIAL_LINKEDIN  || '',
  },
} as const;
