# The project site

The source of `openloam.org`: what OpenLoam is, how to install it and where to get help. Built with [Astro Starlight](https://starlight.astro.build) as static files, without cookies and without anything fetched from other sites.

```bash
cd website
npm ci
npm run dev      # http://localhost:4321
npm run build    # also checks every internal link
npm test
```

It needs a newer Node.js 22 than the app: see `engines` in `package.json`.

## Where the text is

| Page | Source |
| --- | --- |
| Front page, Get started, Support | `src/content/docs/` here, and `src/content/docs/<code>/` for the other languages |
| Self-hosting guide, Releasing, Changelog | `docs/self-hosting.md`, `docs/releasing.md`, `CHANGELOG.md` |
| Help for admins | `docs/help/en/` and `language-packs/<code>/help/` |

`scripts/pages.mjs` writes the last two rows at every build, so change the source and never the written pages. A link to a file that is not a page here goes to the file on GitHub, in the same version.

## The "?" links in admin

An installation with `VITE_HELP_BASE_URL=https://openloam.org/help` links to `/help/<language>/<topic>`. Every such address redirects to the help page. They are built into running sites, so never remove one.

A new language pack with help pages needs a line under `locales` in `astro.config.mjs`.

## Publishing

`.github/workflows/website.yml` builds the site on pull requests that change it. When a release is published it builds from the release's tag and publishes to Cloudflare, so that the guide describes the version people install. It can also be started by hand for a tag. Publishing is skipped until the repository has:

- the variable `WEBSITE_PUBLISH` = `on`
- the secrets `CLOUDFLARE_API_TOKEN` (permission: edit Workers) and `CLOUDFLARE_ACCOUNT_ID`, in the environment `website`
