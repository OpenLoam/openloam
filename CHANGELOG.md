# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
What counts as a breaking change for this project is described in
[docs/releasing.md](docs/releasing.md).

## [Unreleased]

## [0.2.0] - 2027-01-02

There are three new database migrations, for the trailer captions and two-step login:
run `supabase db push` and deploy the edge functions from this version when you upgrade.
No other step is needed. Two-step login stays optional until you choose otherwise. Check
your quizzes if you have removed answers from a question (see Fixed).

### Added
- The source of the project site, in `website/`. The help pages will be at
  `https://openloam.org/help` once the site is open; that is the value for
  `VITE_HELP_BASE_URL`.
- Two-step login for admins and instructors, turned on by each person under My
  profile: after the password they also enter a code from an authenticator app. Once
  it is on, the database gives the account no admin or instructor rights until the
  code has been entered. Needs a database migration. `docs/self-hosting.md` says what
  to do when somebody has lost their authenticator.
- Admin → Settings → Two-step login: choose for which roles it is off, optional or
  required, see who uses it, and reset it for somebody who has lost their
  authenticator. The person is logged out everywhere and told by email. Needs a
  database migration.
- The setup script sets password rules (at least 8 characters with letters and
  digits, as in the site's forms) and turns on Supabase's security emails: password or
  email address changed, authenticator added or removed. Sites that are already
  installed are not changed; `docs/self-hosting.md` says how to set it by hand.
- The lesson editors and the help page say that anyone who has the link to an
  attached file can open it.
- `npm run setup -- --lang <code>` installs a site in one language only.
- Motion under Admin → Design → Theme: None, Calm or Lively. Sites stand still, as
  before, until a level is chosen.
- The setup script can set up Discord: it asks for the keys, saves them where they
  are needed and prints the link that invites the bot.
- The name of the tax can be written in every language the site offers, not only
  Swedish and English. German, French and Spanish pages used to show the Swedish
  field and now show the English name until they get one of their own: fill it in
  under Admin → Settings.
- A site that takes payments through a platform can ask it for a payment's status,
  so an unfinished payment of instructor fees can be continued. The platform needs
  the new optional call in `docs/stripe-platform-contract.md`.
- Captions for a course trailer that is a video file. Needs a database migration.
- Quiz questions can have up to 20 answers and show each participant a chosen number
  of them: the correct one and others picked at random, new ones at every try. The
  order can be random too. Existing quizzes are shown as before.

### Changed
- A change only needs its texts in English. The language packs are completed
  before a release, and `npm run lang:check -- --complete` lists what is missing.
- A help page that a language pack lacks opens in English.
- The tax name saved on a new invoice, and shown to the admin, is the one in the
  language of the admin's emails. It was always the Swedish one.

### Fixed
- Removing an answer in the quiz editor no longer moves the mark for the correct answer to
  another one. **Check your quizzes** if you have removed answers from a question: the wrong
  one may be marked. Answers left empty are not shown to participants.
- The logo no longer shows in a larger size for a moment when changing page.
- A refunded payment for an event keeps the event's name in Admin → Payments
  when the same date has been bought again.
- A menu item for one of the site's own pages is hidden while the page is a draft
  or deleted, instead of leading visitors to a page that is not there.

## [0.1.0] - 2026-12-30

First public release. The list summarises what the platform can do at this
point; it is not a complete history of earlier, unversioned work.

### Added

#### Courses
- Courses with modules and lessons: video (YouTube, Vimeo, Bunny Stream),
  attachments, rich text, quizzes and embeds from an allow-list of services.
- Free and paid courses, free-preview lessons, drip release per module,
  cohorts with optional capacity limits and self-paced cohorts.
- Student dashboard with progress and reflections (private or shared with the
  course staff).
- Course certificates as PDF, with a public page where they can be checked, and
  optionally as signed digital badges (Open Badges 3.0).
- Course export and import as `.kurs.zip`, export to IMS Common Cartridge
  (1.1 and 1.3) and import of Common Cartridge packages.
- Participants can be added by hand, removed and restored.

#### Pages and design
- Block-based pages with drafts, undo and redo, preview per screen size,
  publishing checks and duplication. Blocks include image banners, galleries and
  quotes.
- System pages (home, services, courses, instructors, blog, community, about,
  contact and the legal pages) that can be rebuilt with blocks or left as built-in pages.
- Navigation editor with up to two menu levels, and a page picker for links that
  warns when visitors cannot open the page.
- Design settings: light and dark presets, your own presets, colours, self-hosted
  fonts, shape, layout, header style and a default hero.
- Site lock with a temporary landing page and secret preview links.
- Media library. Images are made smaller and lose their metadata before upload.

#### Languages
- English is built in. Swedish, French, Spanish and German are language packs with
  interface texts, emails and help pages: `npm run lang:add sv`. A new site has
  English only. The legal texts exist in English and Swedish.
- Every public address starts with its language (`/en/courses`, `/sv/courses`).
- Pages, courses, blog posts, services, events, campaigns, tags, menu labels and
  instructor pages can be written in every language the site offers.

#### Campaigns and email
- Campaign landing pages with countdown, coupon, offers and freebie lead
  capture, optionally built from blocks per language.
- Newsletters and campaign emails with templates, placeholders, scheduling and a
  version per language, sent through Resend or Brevo.
- Automatic emails: welcome, drip and inactivity reminders, and your own a while
  after enrolment, after a completed course or before an event.
- Consent per kind of email, confirmation of newsletter sign-ups and one-click
  unsubscribe.
- Cal.com webinar sign-ups as campaign leads.

#### Payments
- Stripe Checkout for courses, services and events, with coupons, refunds and a
  payments overview.
- Tax profile (rate, name, prices including or excluding tax) with optional
  Stripe Tax.
- Invoice orders for business customers (services and courses), handled in an
  invoices tab without Stripe.
- A payments module that can be switched off, which hides prices and replaces
  buy buttons with a contact button.
- Old purchase records can be deleted automatically 7 years or more after the end
  of the year. Off by default.

#### Services, events, blog and community
- Service pages with categories, purchases and booking requests.
- Events with sign-ups, capacity limits, reminders and recurring dates.
- Blog with tags, scheduled publishing, RSS and link previews.
- Import from WordPress with images, comments and redirects from the old
  addresses, and export to WordPress or Markdown.
- Reviews with moderation.
- Optional Discord integration: account linking, member role and per-course
  channel structure with roles that unlock module by module, and a check that
  tells what is wrong with the setup.

#### Roles and administration
- Admin and instructor roles; instructors manage only their own courses,
  participants, reflections and reviews (team mode).
- Public instructor pages, off until the instructor turns them on.
- Fees for instructors per enrolment, with statements paid by card or invoice.
- Modules to switch features on or off, a setup guide for new sites, help links
  and a support contact link. Admin asks before unsaved changes are lost.

#### AI assistants
- Connect your own assistant, such as Claude, with a personal key (MCP). Per area
  you choose whether it can read or also leave drafts and proposals. It can never
  publish. Off until an admin makes a key.

#### Search engines and accessibility
- Sitemap with language versions, `robots.txt`, one real address per page and
  link previews.
- Work towards WCAG 2.1 AA, with an automatic check every night and an
  accessibility statement page.

#### Security and privacy
- Row-level security and explicit grants on all tables; default privileges
  revoked for public roles.
- A security audit script with a baseline, and a nightly health check
  (leak test with the public key, security advisor, accessibility and more).
- CAPTCHA (Cloudflare Turnstile) on sign-up, sign-in and password reset.
- Videos and other embeds load only when the visitor agrees, except from Bunny Stream.
- Event sign-ups are deleted 12 months after the event, and service bookings
  after 3 years. Purchases are kept.
- Missing integration keys never crash the site; the feature is hidden or
  reports "not configured".

#### Installation
- Experimental installer (`npm run setup`) that creates a Supabase project,
  applies the schema, configures auth, edge functions, cron jobs and Vercel, and
  installs a tagged release with `--ref`.
- Read-only installation check (`scripts/setup/verify-install.mjs`).
- Self-hosting guide (`docs/self-hosting.md`) and a release process
  (`docs/releasing.md`). Building needs Node.js 22.12 or later.

[Unreleased]: https://github.com/openloam/openloam/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/openloam/openloam/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/openloam/openloam/releases/tag/v0.1.0
