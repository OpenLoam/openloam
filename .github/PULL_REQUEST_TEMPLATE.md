## What and why

<!-- What does this change, and why? Link the issue: Closes #123 -->

## Checklist

See [CONTRIBUTING.md](../CONTRIBUTING.md) for the details behind each item.

- [ ] Every commit is signed off (`git commit -s`, Developer Certificate of Origin).
- [ ] `npm run lint`, `npm run test` and `npm run build` pass locally (and `npm run test:edge` if edge functions changed).
- [ ] New or changed behaviour has tests.
- [ ] If an AI tool wrote a substantial part of the change, I have reviewed every line and disclosed it with an `Assisted-by:` (or `Co-Authored-By:`) trailer ([AI-assisted contributions](../CONTRIBUTING.md#ai-assisted-contributions)).
- [ ] New user-facing text has an i18n key in English (`src/i18n/locales/en/`). Other languages are welcome but not required.
- [ ] Added a line under `## [Unreleased]` in [CHANGELOG.md](../CHANGELOG.md), or this change does not affect people running a site.

### Database changes (skip if none)

- [ ] RLS is enabled on every new table, with separate policies per operation and `TO authenticated` / `TO anon` written out.
- [ ] Explicit `GRANT`s for new tables and functions.
- [ ] `SECURITY DEFINER` functions set `search_path`, check `is_admin()` where relevant, and have `EXECUTE` revoked from `PUBLIC, anon`.
- [ ] Ran `supabase/security_audit.sql`; `scripts/health/audit-baseline.tsv` is updated if policies or grants changed on purpose.
- [ ] The migration ends by setting `admin_settings.schema_version`.
