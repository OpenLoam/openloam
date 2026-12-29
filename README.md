<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/openloam-logo-dark.svg">
    <img src="brand/openloam-logo-color.svg" alt="OpenLoam" width="320">
  </picture>
</h1>

OpenLoam is a personal platform for coaches and educators: a website, online courses, services, bookings and a community in one place that you run yourself. It is open source, and nothing is locked behind an enterprise tier.

> **Status: early version.** This is the first public release, and few sites run it so far. See [Known gaps](docs/self-hosting.md#known-gaps-and-what-does-not-work-yet) in the self-hosting guide before you rely on it.

## Screenshots

The site in the pictures is made up.

![The start page of a drawing teacher's site, with a menu, a heading over a drawn landscape and two buttons](docs/images/screenshot-home.png)

![A course page with price, buying options, a picture and the list of modules and lessons](docs/images/screenshot-course.png)

![The Design tab in admin, with theme presets and a live preview](docs/images/screenshot-admin.png)

## Run it yourself or let us run it for you

- **Run it yourself.** The software is free and open source. Follow the [self-hosting guide](docs/self-hosting.md) for a Supabase project, Vercel and optional integrations, or start with the [local quick start](#quick-start-local-development) below.
- **We run it for you.** LearningLoam is the planned official hosted service, built on the same software. It is not open yet; a link will be added here when it is.

## Features

Features are organised as modules that an admin can switch on or off (Admin -> Settings). The list below is taken from the module registry (`src/modules/registry.ts`), the pages in `src/pages/`, the Supabase edge functions and the Vercel `/api` functions.

- **Courses.** Modules and lessons with video, attachments and a rich-text editor. Free and paid courses, cohorts and self-paced study, free-preview lessons, student dashboard with progress, reflections (private or shared with the course team), certificates, export and import (`.kurs.zip` and Common Cartridge), and duplication of courses.
- **Services.** Service pages with categories, purchases and booking requests.
- **Events.** Meetups and webinars with signups, capacity limits, confirmation and reminder emails, and recurring events with exceptions.
- **Blog.** Posts with tags and scheduled publishing, an RSS feed, Open Graph tags for link previews, and import from WordPress.
- **Campaigns.** Campaign landing pages with lead capture, freebies, a campaign email sequence and per-lead unsubscribe.
- **Newsletter and email.** Newsletters, campaign emails, scheduled and automatic emails, welcome, drip and inactivity reminders, email preferences and unsubscribe links.
- **Reviews.** Testimonials that go through moderation.
- **Community.** A community page with optional Discord integration: linking a user's Discord account, a member role, and per-course channel structure with roles that unlock module by module.
- **Payments.** Stripe checkout for courses, services and events, coupons, refunds, invoice orders for companies and a payments overview. The payments module can be switched off, in which case paid content is shown without price and a contact button replaces the buy button.
- **Block-based pages.** Custom pages at `/<language>/page/:slug` built from blocks, and campaign pages built from the same blocks.
- **Design system.** Theme presets, colours, fonts (self-hosted, no external font CDN), shape, layout, header style and a configurable hero per page, all editable in the admin and applied as CSS variables.
- **Site lock.** A temporary landing page while the site is being prepared, with a secret preview link.
- **Instructors.** Give people access to teach and manage their own courses only.
- **Languages.** English is built in; other languages are packs that can be added and removed. Swedish, French, Spanish and German come with the code and are installed with one command.
- **Safe without keys.** Optional integrations (Stripe, Resend or Brevo, Discord, Cal.com, Cloudflare Turnstile, Bunny video, Google Analytics) are hidden or report "not configured" instead of crashing when their keys are missing.

## Tech stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router v6, React Query, i18next, Tiptap.
- **Backend:** [Supabase](https://supabase.com) (PostgreSQL with row-level security, Auth, Storage, Edge Functions on Deno, `pg_cron`).
- **Hosting:** the frontend and a few serverless functions in `/api` are built for [Vercel](https://vercel.com).
- **Optional services:** Stripe, Resend or Brevo (email), Discord, Cal.com, Cloudflare Turnstile, Bunny Stream.

## Quick start (local development)

Requirements: Node.js 22.12 or later (CI uses 22) and npm. To run the backend locally you also need the [Supabase CLI](https://supabase.com/docs/guides/local-development) and Docker.

```bash
git clone https://github.com/openloam/openloam.git openloam
cd openloam
npm ci

# Start a local Supabase stack (applies supabase/migrations and supabase/seed.sql)
supabase start

# Configure the frontend
cp .env.example .env
# Edit .env: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the values
# printed by `supabase start` (or `supabase status`). The rest is optional.

npm run dev
```

Register an account on the running site, then make it an admin:

```bash
bash scripts/make-admin.sh you@example.com
```

Other commands:

```bash
npm run test    # Vitest, run once
npm run lint    # ESLint
npm run build   # Production build
```

Edge functions have their own tests, which need [Deno](https://deno.com): `npm run test:edge`.

## Self-hosting

To run OpenLoam for real (Supabase project, edge functions and secrets, Vercel, first admin, optional integrations) follow [docs/self-hosting.md](docs/self-hosting.md). Set the **tax profile** (seller country, tax name and rate, prices including or excluding tax) early, in Admin -> Payments -> Payment settings; the default is Swedish VAT at 25 %. There you also choose whether checkout uses Stripe Tax, see [section 3 of the guide](docs/self-hosting.md#3-tax-profile-do-this-early).

## Security

Found a vulnerability? Report it privately as described in [SECURITY.md](SECURITY.md), which also lists which features only hide things in the user interface.

## Contributing

OpenLoam is maintained by one person. Replies to issues and pull requests can take a few weeks. If you would like to help maintain the project, start by contributing and say so. See [GOVERNANCE.md](GOVERNANCE.md) for who decides what.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Read the architecture notes and database security rules in [CLAUDE.md](CLAUDE.md) before changing the schema. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to contribute. Contributions are accepted under the Developer Certificate of Origin (sign off your commits with `git commit -s`); there is no contributor license agreement. Report security problems privately, not as public issues: see [SECURITY.md](SECURITY.md).

The code is developed with substantial help from [Claude Code](https://claude.com/claude-code), and the maintainer is responsible for all of it. AI-assisted contributions are welcome under the same terms: read, understand and test what you send, and say which tool you used. See [AI-assisted contributions](CONTRIBUTING.md#ai-assisted-contributions).

## License

OpenLoam is licensed under the [GNU Affero General Public License v3.0](https://www.gnu.org/licenses/agpl-3.0.html) (AGPL-3.0). If you run a modified version as a network service, you must make your source code available to its users. The [LICENSE](LICENSE) file also contains additional terms under section 7(b): the notice "Powered by OpenLoam" and its source code link must be kept in the user interface (where it shows its legal notices, e.g. the footer or an About page).

## Trademark

The license covers the code, not the names. OpenLoam and LearningLoam and their logos are trademarks of Jens Malmström. You may run, change and share the code, and say truthfully that your site is built on OpenLoam. You may not use the names or logos for your own product, service or domain, or present a modified version as the official one. [TRADEMARKS.md](TRADEMARKS.md) has the full rules.
