# Releasing

This document describes how versions of this project are numbered, what goes
into the changelog and how a release is tagged. Self-hosters and the installer
(`npm run setup -- --ref <tag>`) install tagged releases, so a tag is a promise
that everything in it works together.

## Version numbers

The project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
`MAJOR.MINOR.PATCH`.

- **PATCH** (`0.1.0` → `0.1.1`): bug fixes and documentation. No new settings,
  no migration that needs anything beyond `supabase db push`.
- **MINOR** (`0.1.0` → `0.2.0`): new features that are backwards compatible.
  New migrations are fine as long as they apply automatically. New
  environment variables and edge function secrets must be optional (the site
  keeps working without them).
- **MAJOR** (`1.0.0` → `2.0.0`): breaking changes, see below.

While the version is `0.x`, a breaking change bumps **MINOR** instead of MAJOR
(`0.1.0` → `0.2.0`), as semver allows. It must still be listed under a
`### Breaking` heading in the changelog.

### What counts as breaking

A change is breaking if an existing installation can stop working, or lose
data or settings, when it upgrades without reading the changelog. In
particular:

- **Migrations that need a manual step**: data that must be moved by hand, a
  setting that must be entered before or after `supabase db push`, a cron job or
  Vault entry that must be changed, or a migration that fails on existing data.
- **Changed `admin_settings` formats without parser support**: a JSON setting
  (`design_tokens`, `navigation`, `modules`, `tax_profile`, …) whose stored
  value is no longer read correctly. Raising the `v` of a setting is fine only
  when the parser still reads the old version.
- **Removed or renamed edge functions** or `/api` endpoints that something
  outside the frontend calls (webhooks, cron jobs, external scripts).
- **Removed, renamed or newly required environment variables and secrets**
  (Vercel, Supabase edge function secrets, GitHub Actions secrets used by the
  workflows).
- Removed public routes, or a changed `.kurs.zip` schema version that older
  files can no longer be imported into.

Adding optional fields, new tables, new functions or new optional settings is
not breaking.

## Changelog

`CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

- Every pull request that changes behaviour adds a line under
  `## [Unreleased]`, grouped as `Added`, `Changed`, `Deprecated`, `Removed`,
  `Fixed`, `Security` or `Breaking`.
- Write for the person running a site: what changed and what they have to do.
  Manual upgrade steps belong in the changelog entry, not only in a pull
  request.
- Leave out details that only concern one particular installation.

## Making a release

Security fixes are normally released as patch releases; the extra steps (private
advisory fork, advisory text, `### Security` entry) are in
[security-process.md](security-process.md).

1. Make sure `main` is green (lint, tests, build, Deno tests) and that the
   latest edge function deploy succeeded.
2. Complete the language packs. A change only needs English, so texts may be
   missing in the packs; the site shows those in English. List them with
   `npm run lang:check -- --complete` (one language: `npm run lang:check -- sv --complete`),
   translate them, and run `npm run lang:generate`. Swedish should be complete in
   every release; the other packs when somebody can translate them.
3. Decide the new version from the `Unreleased` section, using the rules above.
4. In one pull request:
   - set `"version"` in `package.json` to the new version;
   - rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and add a new, empty
     `## [Unreleased]` above it;
   - update the comparison links at the bottom of `CHANGELOG.md`.

   The test `src/test/changelog.test.ts` fails if `package.json` has a version
   that has no heading in `CHANGELOG.md`.
5. Merge the pull request, then tag the merge commit on `main`:

   ```bash
   git switch main && git pull
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

   Tags are annotated (`-a`), start with `v`, and are never moved or deleted
   once pushed. A mistake is fixed with a new patch release.
6. Optionally create a GitHub release from the tag and paste the changelog
   entry.

### Migrations and edge functions belong together

A tag is installed as a whole: the installer clones the tag and applies
`supabase/migrations/` and deploys `supabase/functions/` from the same commit.
So, in every tag:

- every migration that an edge function or the frontend depends on is
  included, and no function relies on a migration that only exists later;
- `admin_settings.schema_version` written by the last migration matches the
  newest file in `supabase/migrations/`;
- edge functions are deployed from the tagged commit, not from a later `main`.

Do not tag a commit where a migration has been merged but the code that uses
it has not, or the other way around.

## Deploying a release

By default, an installation deploys whatever is on `main`. The optional
workflow `.github/workflows/release-deploy.yml` deploys a **tag** instead, so
that production only runs a version that was released on purpose.

How it works:

- Vercel builds branches, not tags. The workflow therefore moves a branch called
  `release` to the tag's commit, and Vercel's **Production Branch** is set to
  `release`. Pushes to `main` then only produce preview deployments.
- The same run publishes the edge functions from the tagged commit
  (`supabase functions deploy --yes`, as the regular edge function workflow
  does), after running the Deno tests on that commit. Migrations are still
  applied by you (see "Migrations and edge functions belong together").

One-time setup:

1. Vercel -> Project -> Settings -> Git -> Production Branch: `release`.
2. The repository secrets `SUPABASE_PROJECT_ID` and `SUPABASE_ACCESS_TOKEN`
   (the same as for the regular edge function workflow) must exist. The
   workflow fails loudly if they are missing and never prints them.
3. If you switch to releasing from tags, turn off the deploy from `main`:
   disable `.github/workflows/deploy-edge-functions.yml` in your fork, or
   remove its `push` trigger. If it stays on, production edge functions follow
   `main` and not the tag, so they can get out of step with the frontend on
   `release`. The two workflows do not share a concurrency group, so they can
   also run at the same time.
4. Add a secret `RELEASE_PUSH_TOKEN` (a token with `contents` and `workflow`
   write access to this repository). It is required whenever workflow files
   under `.github/workflows/` differ between the tag and the current `release`
   branch (in practice almost always), including the first time `release` is
   created, because the default `GITHUB_TOKEN` may not update such a ref. The
   workflow checks this before running tests or publishing anything and stops
   with an error if the token is needed but missing, so the functions are never
   published without `release` being able to follow.

Running it:

1. Actions -> **Release deploy (from tag)** -> Run workflow, with `tag` set to
   for example `vX.Y.Z`.
2. The workflow checks that the tag has the format `vX.Y.Z` (an optional
   suffix such as `-rc.1` is allowed), that it exists and that its commit is on
   `main`. It then runs the Deno tests, publishes the edge functions and
   finally points `release` at the tag's commit. Vercel builds that branch.
3. Check that the Vercel production build and the edge functions are green.

Rolling back: run the workflow with an older tag and tick **allow_rollback**.
Without it, the run stops if the tag is not newer than `release`, because
moving the branch backwards needs a forced update. Roll back the database
separately if a migration was involved; this workflow does not touch the
database.

Why a branch and not a deploy hook: a branch keeps the history of what was in
production (`git log release`), lets Vercel build with its normal Git
integration, and needs no secret URL. A deploy hook builds whatever its
configured branch points to, so a branch is needed to select the tag anyway,
and the hook URL is a secret that anyone holding it can trigger.

## Installing a release

The installer takes a tag with `--ref`:

```bash
npm run setup -- --config install.json --ref vX.Y.Z
```

`--ref` should always point to a release tag. Without it the installer uses the
current checkout and warns about it; a branch name works but is not a release
and can change under you.

Upgrading an existing installation: read the changelog entries between your
version and the new one, do the manual steps listed under `Breaking`, then
apply migrations and deploy edge functions from the new tag.

## Upgrading and rolling back

The aim is that a release can be undone by going back one version of the
frontend and the edge functions, without touching the database. Two things make
that possible: a backup before every upgrade, and the expand/contract rule for
migrations.

### Before an upgrade

1. **Take a backup.** Use a Supabase dump (`supabase db dump`, plus a copy of
   the Storage buckets) or Point-in-Time Recovery where your Supabase plan has
   it. Check that the backup finished before you continue.
2. **Read the changelog** between your version and the new one, in particular
   every `### Breaking` heading, and do the manual steps listed there.
3. Note the tag you are running now. It is what you roll back to.

### The expand/contract rule for migrations

Schema changes that remove or rewrite something are split over two releases:

- **Expand (release N):** add new columns, tables, functions and policies. Keep
  everything the previous release reads and writes. New columns are nullable or
  have a default, so the previous release can still insert rows. Code starts
  using the new structure.
- **Contract (release N+1 or later):** once no supported release uses the old
  structure, remove it in a separate migration.

Consequences:

- Release N works against the database of release N and N-1, so the frontend and
  edge functions can be rolled back one version without a database rollback.
- A migration that contains `DROP COLUMN` or `DROP TABLE` must carry a comment
  line `-- contract: <why it is safe, and since which release nothing uses it>`.
  The test in `src/test/migrations.test.ts` fails otherwise (it only checks
  migrations newer than the one it was introduced with). The marker is a
  reviewer's prompt, not a proof: the author still has to check that the
  previous release does not use the object.
- Renaming is expand and contract: add the new name, copy the data, switch the
  code, and drop the old name in a later release.
- Changelog entries for a contract migration go under `### Breaking` when an
  installation could lose data.

### Rolling back the frontend

Promote an earlier Vercel deployment to production (Deployments → the old
deployment → Promote to Production, or Instant Rollback). If you deploy from a
tag, run the workflow with the older tag and **allow_rollback** instead (see
[Deploying a release](#deploying-a-release)). Do not move or delete the tag itself.

### Rolling back the edge functions

Deploy the functions again from the previous tag: check out that tag and run the
edge function deploy for it (the same commands or workflow as for a normal
release, see section 5 of [self-hosting.md](self-hosting.md)). A function cannot
be rolled back in the Supabase dashboard, so there is no shortcut.

### The database

Prefer a **forward fix**: a new migration that corrects the problem, released as
a patch. Because of the expand rule, the previous frontend and functions keep
working in the meantime.

Restoring the database from backup is the **last resort**. Everything written
after the backup is lost: new signups, enrollments, payments recorded in the
database, progress, reflections and settings changes. Payments made in Stripe
in that window exist at the provider but not in the database and must be
reconciled by hand, and mail already sent cannot be recalled. Pause the site
(the "locked" mode in the admin) or stop writes before restoring, restore into a
new project first when you can, and run `supabase/security_audit.sql` and the
verification steps in [self-hosting.md](self-hosting.md) afterwards. Then check
that `admin_settings.schema_version` matches the code you run.
