# Contributing to OpenLoam

Thank you for wanting to help. This document explains how to report problems,
how to send changes, and which terms apply to your contribution.

OpenLoam is maintained by one person. Replies to issues and pull requests can
take a few weeks. If you would like to help maintain the project, start by
contributing and say so. Who decides what, and how a contributor can get more
responsibility, is described in [GOVERNANCE.md](GOVERNANCE.md).

## What is welcome

During the first year after the first public release:

- **Fixes, translations and documentation** are welcome straight away.
- **New features** need an agreed issue first. Describe what you want to do and
  wait for a yes before you write the code. Every feature has to be looked after
  for years, so the answer can be no even when the idea is good.

## Reporting problems and ideas

- Bugs and feature ideas: open a [GitHub issue](https://github.com/openloam/openloam/issues).
  Describe what you expected, what happened, and how to reproduce it.
- **Security problems must not be reported as public issues.** Use GitHub's
  private reporting instead: go to the repository's **Security** tab and choose
  **Report a vulnerability** (GitHub Security Advisories). Include what is
  affected and how to reproduce it. Do not post details publicly until a fix is
  available, or until the time given in [SECURITY.md](SECURITY.md) has passed.

## Sending a change

1. Fork the repository and create a branch from `main`.
2. Keep the change small and focused on one thing. For a new feature or a larger
   change, agree on it in an issue first (see "What is welcome").
3. Make sure these pass locally:

   ```bash
   npm run lint
   npm run test
   npm run build
   ```

   If you change edge functions, also run their tests (they need [Deno](https://deno.com)):

   ```bash
   npm run test:edge
   ```

4. Open a pull request against `main` and describe what and why.
5. If the change affects people running a site, add a line under
   `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md). Versions and releases are
   described in [docs/releasing.md](docs/releasing.md).

Read [CLAUDE.md](CLAUDE.md) for the architecture and conventions before you start.

### Database changes

The anon key is public, so row level security and grants are the only protection.
Before writing a migration, read the section "Database security — rules" in
[CLAUDE.md](CLAUDE.md). In short:

- Enable RLS on every new table in `public`, with separate policies per operation
  and the role (`TO authenticated` / `TO anon`) written out. Use
  `(SELECT auth.uid())`. `UPDATE` policies need both `USING` and `WITH CHECK`.
- Add explicit `GRANT`s for new tables and functions.
- `SECURITY DEFINER` functions need `SET search_path`, an admin check where
  relevant, and `REVOKE EXECUTE ... FROM PUBLIC, anon`. When you replace an
  existing function, keep its guard.
- Create views with `security_invoker = true`.
- Never authorize through `user_metadata`. Use `public.is_admin()`.
- Enforce business rules and lock status fields in the database, not only in the UI.
- Run `supabase/security_audit.sql` after the change. If the change intentionally
  alters policies or grants, update `scripts/health/audit-baseline.tsv`.
- Follow expand/contract: add new columns and tables first, and remove or
  rename things only in a later release, so the previous release keeps working
  against the new schema and a release can be rolled back without touching the
  database. A migration with `DROP COLUMN` or `DROP TABLE` needs a comment line
  `-- contract: <reason>` (checked by `src/test/migrations.test.ts`). See
  [docs/releasing.md](docs/releasing.md#upgrading-and-rolling-back).

### Translations

The whole interface, including the admin area, can be translated. English is
built in, and every other language is a language pack.
Do not hard-code strings: add every new text in the interface or in an email as
an i18n key.

- **Only English is required**, in `src/i18n/locales/en/`.
- **Other languages are optional.** Add them if you know them. A text that is
  missing from a pack is shown in English, and the packs are updated before a
  release.
- **The built-in legal texts** (privacy policy, terms, accessibility statement) are
  the exception: they are kept in both English and Swedish.
- **Texts in emails** go in `supabase/functions/_shared/emailTexts.en.json`. Run
  `npm run lang:generate` afterwards and commit the generated files.

To add or improve a language, see [language-packs/README.md](language-packs/README.md).

## Developer Certificate of Origin (DCO)

OpenLoam uses the Developer Certificate of Origin instead of a contributor
license agreement. You keep the copyright to your contribution. By adding a
sign-off line to a commit, you certify the statements below.

Every commit in a pull request must contain a line like

```
Signed-off-by: Your Name <your.email@example.com>
```

Add it automatically with `git commit -s`. The name and email must be real and
match your commit author. To add the line to your latest commit, run
`git commit --amend -s --no-edit`; to add it to several commits, rebase and sign
them off. Pull requests with unsigned commits will not be merged.

For pull requests from forks, the `DCO` check (`.github/workflows/dco.yml`,
`scripts/ci/check-dco.sh`) fails when a commit has no `Signed-off-by:` line whose
email matches the commit author. Merge commits are skipped. To fix a failing
check, sign off all commits in the pull request and push the branch again:

```
git rebase --signoff origin/main
```

The `Secret scan` check (gitleaks) also runs on every pull request. If it
reports a finding, remove the secret and rotate it; do not just delete it in a
later commit. Known harmless findings (test fixtures) are listed in
`.gitleaks.toml`. Changes to `.github/` and `.gitleaks.toml` from forks are
reviewed with extra care, and the scan reads its rules from the base branch.

The text below is Developer Certificate of Origin, Version 1.1, from
<https://developercertificate.org/>:

```
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

## AI-assisted contributions

You may use AI coding assistants (chat assistants, code completion, agents) to
work on OpenLoam. The project itself is developed with AI assistance, and the
rules below apply to maintainers as well.

**You are the author.** The person who signs off a commit is responsible for it,
whoever or whatever typed it. The DCO sign-off means the same thing as for any
other code: you have reviewed the contribution and, to the best of your
knowledge, you have the right to submit it under the project's license.
"The AI wrote it" does not change that.

Before you open a pull request:

- **Read and understand every line.** You should be able to explain what the
  change does and why, and to answer review questions without asking the tool.
  Pull requests that look like unreviewed tool output may be closed without a
  detailed review.
- **Test it.** Run the checks in [Sending a change](#sending-a-change), and add
  tests for new behaviour. Database changes follow the same rules as any other
  migration. Pay extra attention to RLS policies, grants and `SECURITY DEFINER`
  functions, because assistants often get these subtly wrong.
- **Watch for copied code.** Assistants can reproduce code from their training
  data. If a suggestion contains a license header, a copyright notice, or a
  large or distinctive piece of code you recognise from another project, find
  the source. Then either follow its license, if that license is compatible with
  AGPL-3.0-only (and keep the notice), or rewrite the code yourself. New
  dependencies must also have licenses compatible with AGPL-3.0-only.
- **Check your tool's terms.** Only use tools whose terms let you submit their
  output under the project's license, without restrictions or claims on the
  output.
- **Keep secrets and other people's data out of prompts.** Do not paste
  credentials, `.env` files, production data or personal data into an AI tool.

**Disclose the assistance.** When an AI tool wrote a substantial part of a
commit (more than single-line completions), add a trailer naming the tool:

```
Assisted-by: <tool and model>
Signed-off-by: Your Name <your.email@example.com>
```

Some tools add `Co-Authored-By: <tool> <address>` automatically. That is also
accepted as disclosure. It does not make the tool a co-author in a legal sense,
and the person in `Signed-off-by` remains the author. Disclosure is not held
against a contribution. It helps reviewers know where to look.

**Issues and security reports** must describe a problem you have confirmed
yourself. Do not file AI-generated bug or vulnerability reports that you have not
reproduced. They take maintainer time and will be closed.

A note on copyright: in many countries, material generated entirely by an AI
without human creative input may not be protected by copyright. Your
contribution is licensed under the project's license (see below) to the extent
that it is protected. This does not change any of the obligations above. If in
doubt, write the code yourself.

## License of contributions

Your contribution is licensed under the project's license, the
[GNU Affero General Public License v3.0](LICENSE) including the additional terms
in that file. Use of the name and logo is governed by [TRADEMARKS.md](TRADEMARKS.md).
