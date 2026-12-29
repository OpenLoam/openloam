# Security process

How the maintainers of OpenLoam handle vulnerability reports and ship
security fixes. Reporters: see [SECURITY.md](../SECURITY.md) for how to report.
Maintainers: this is the checklist. Version numbers and tagging follow
[releasing.md](releasing.md).

## Principles

- Reports go through **GitHub private vulnerability reporting**, or by email to
  **security@openloam.org** (a forwarding alias to the maintainer, never a
  personal address). Nothing about an unfixed problem appears in public issues,
  pull requests, commit messages, discussions or CI logs before the advisory is
  published.
- Only the latest tagged release is supported (see SECURITY.md). A fix ships
  as a new **patch release**; there are no backports.
- We credit the reporter unless they ask not to be named.

## Response times

SECURITY.md promises an acknowledgement **within two weeks**. Internally we aim
higher:

| Step | Target |
|---|---|
| Acknowledge the report | within **2 days** during the first month after the first public release, then within **2 weeks** (the promise in SECURITY.md) |
| First assessment (valid? severity?) | within 1 week of acknowledging |
| Update to the reporter | at least every 2 weeks until the advisory is published |

Fix targets, counted from the day the report is confirmed as valid. They are
goals for a small project run by volunteers, not guarantees:

| Severity (CVSS base score) | Typical example here | Target |
|---|---|---|
| **Critical** (9.0-10.0) | Anyone can read or write private data through the API; admin takeover | as soon as possible, target **7 days** |
| **High** (7.0-8.9) | A participant reads other participants' data; a missing check in an edge function | within **30 days** |
| **Medium** (4.0-6.9) | Needs special conditions or a logged-in victim; limited data exposure | next regular release, at most **60 days** |
| **Low** (0.1-3.9) | Hardening, minor information leak | next regular release, at most **90 days** |

If a fix will take longer, tell the reporter why and agree on a new date. The
default coordinated disclosure window is **90 days** from the report; it can be
shortened if the problem is already being exploited. SECURITY.md tells reporters
that they may publish after it, even if they have not had a reply.

## Flow

### 1. Receive and acknowledge

1. A report arrives under **Security -> Advisories** (state: *Triage*), or by
   email to the address in SECURITY.md. If it came by email, create a draft
   advisory yourself and continue there so everything is in one place.
2. Reply in the advisory thread: thank the reporter, say who handles it, and
   give the next step and date. Do this within the targets above.
3. Check that the report is not also a public issue or discussion. If it is,
   ask the reporter to move it, and hide or delete the public text.

### 2. Reproduce and assess severity

1. Reproduce locally (`supabase start`), never against someone's production
   site. Note which versions are affected and whether only `main` or also the
   latest tag is.
2. Score it roughly with the CVSS calculator in the advisory. Rules of thumb
   for this project:
   - Reachable with only the public anon key, without logging in: usually
     **High** or **Critical** (the anon key is public by design, see
     SECURITY.md).
   - Needs an account: Medium to High, depending on whose data is exposed.
   - Needs admin or instructor rights: usually Low to Medium.
   - Hidden in the UI but allowed by the API: first check "Hiding is not
     access control" in SECURITY.md. If it is already a documented limitation
     it is not a vulnerability; explain this politely and consider improving
     the docs.
3. Decide: *accept* (continue), *needs more information* (ask), or *close*
   (not a vulnerability, explain why). Record the decision in the advisory.

### 3. Fix in the temporary private fork

1. In the advisory, choose **Start a temporary private fork**. Work only
   there. Branches, commits and pull requests in the private fork are
   invisible to the public.
2. Keep the fix minimal: no refactoring or feature work. Add a test that fails
   without the fix (Vitest, Deno or an SQL test under `supabase/tests/`).
3. Run `npm run lint`, `npm run test`, `npm run build` and, for edge functions,
   `npm run test:edge`. CI and status checks do not run
   in a temporary private fork, so run lint, test and build locally before
   merging.
4. Invite the reporter to review the fix if they want to.
5. If the fix touches the database (RLS policies, grants, `SECURITY DEFINER`
   functions), follow the database rules in
   [CONTRIBUTING.md](../CONTRIBUTING.md): RLS and explicit grants,
   `search_path` and admin checks on `SECURITY DEFINER` functions,
   `security_invoker` views, setting `admin_settings.schema_version` at the end
   of the migration, and running `supabase/security_audit.sql` and updating its
   baseline. Policies are OR'ed, so drop the old, too generous policy by name.
6. Do not describe the vulnerability in commit messages or pull request titles
   (write "Harden access check", not the exploit).

### 4. Request a CVE (optional)

For Medium and above, request a CVE from within the draft advisory (GitHub is
the CNA). It can be done before publishing and does not delay the fix.

### 5. Patch release

Follow [releasing.md](releasing.md), with these notes:

1. Pull requests in the temporary private fork cannot be merged one by one.
   An admin merges all open pull requests at once from the advisory with
   **Merge pull request(s)**. They must be conflict-free, and only one pull
   request can be merged into the fork's `main`. Merging makes the fix code
   public, so do it **immediately before** the release steps, not days earlier.
2. Put the version bump and the changelog edits either in the same private
   pull request, or in a normal pull request right after merging (not in a
   second private pull request). Choose the version as releasing.md step 2
   says: the next **PATCH** version (`0.1.0` -> `0.1.1`) if `Unreleased`
   contains only fixes, otherwise the version those rules give (MINOR), since
   there are no backports. Rename `## [Unreleased]` to the new version and
   date, add the `### Security` entry (template below) and update the
   comparison links. `src/test/changelog.test.ts` checks that the version has
   a changelog heading.
3. Make sure `main` is green and the latest edge function deploy succeeded,
   then tag `vX.Y.Z` (annotated, never moved) and push the tag. Create a
   GitHub release from the tag.
4. A migration that applies with `supabase db push` is allowed in a patch
   release (see releasing.md). If the fix needs a manual step, or changes
   behaviour people depend on, also list it under `### Breaking` and bump MINOR
   while the version is `0.x`.

Edge functions and migrations:

- Edge functions are deployed from the tagged commit. Check that the deploy
  run succeeded; a failed deploy leaves the old, vulnerable versions running.
- A migration (policy, grant or function change) only helps installations
  that **run it**. Self-hosters must apply the migrations from the new tag
  (see "Upgrading" in [self-hosting.md](self-hosting.md)). Say so clearly in
  the advisory and the changelog entry, and name the migration file.
- Never edit an old migration to fix a problem; add a new one. The fix must
  also work on installations that already applied the old one.

### 6. Publish the advisory

1. Complete the advisory (template below): affected versions, patched version,
   severity, CWE, credits.
2. Publish it **after** the tag exists and the release is available, so users
   can act on it immediately.
3. Reply to the reporter with the link and thank them (message below). Add
   them under **Credits** in the advisory unless they declined.
4. If the same weakness could exist elsewhere, search for the pattern and fix
   it as a normal change. Consider adding a check to
   `supabase/security_audit.sql` or the health check so it cannot return.

## Templates

### Advisory

```text
Title: <short, neutral description, e.g. "Missing authorization check in <function>">

Severity: <Critical | High | Medium | Low>  (CVSS vector: <vector>)
CWE: <e.g. CWE-862 Missing Authorization>
Affected versions: >= <first affected version>, < <fixed version>
Patched version: <fixed version>

### Summary
One or two sentences: what is affected and what an attacker could do.

### Impact
Who is affected (all installations, or only those using <module>), what data or
actions are exposed, and what an attacker needs (no account, a participant
account, admin).

### Patches
Fixed in <fixed version> (tag v<fixed version>).
Self-hosted installations must also apply the migration `<file>.sql`
(`supabase db push`) and make sure the edge functions are redeployed from the tag.
<Or: No migration or secret changes are needed.>

### Workarounds
<Steps that reduce the risk before upgrading, or "None; please upgrade.">

### Credits
Thanks to <reporter> for reporting this responsibly.

### References
- CHANGELOG.md, section [<fixed version>]
```

### CHANGELOG entry

Under the new version heading, never under `Unreleased` after release:

```markdown
### Security
- <What was wrong, in plain words, without a working exploit.> Affects
  <versions / modules>. Severity: <level>. Advisory: <GHSA link>. Thanks to
  <reporter> for the report.
  **Action required:** apply `<migration>.sql` (`supabase db push`) and
  redeploy edge functions. <Or: no action beyond upgrading.>
```

### Thank-you message to the reporter

```text
The fix is released in <version> and the advisory is published: <link>.
Thank you for reporting this responsibly and for the clear write-up. You are
credited in the advisory <unless you asked otherwise>. If you find anything
else, please keep reporting it the same way.
```

## Practice run

Do this once before the first public release, and again after changing the
process. It uses your own repository, so nobody else is involved. Private
vulnerability reporting only exists for public repositories, so the practice
run needs a public test repository, for example an empty public practice
repository. A fork of a private repository is private and does not work.

1. **Enable the feature.** In the repository: **Settings -> (section
   "Security and quality") -> Advanced Security -> Private vulnerability
   reporting -> Enable**. Check that **Security ->
   Report a vulnerability** is visible to someone who is not a maintainer
   (a private window or a second account).
2. **File a test report.** From **Security -> Report a vulnerability**, fill in
   a harmless fake report, for example the title "TEST: practice run", the
   description "Practice run of the security process; please ignore." Submit it.
3. **Acknowledge.** Open **Security -> Advisories**, open the report and reply
   as described in step 1 of the flow. Note how long it took you to notice it
   and whether you got a notification (check notification settings and which
   address receives them). Fix the setup if the report was easy to miss.
4. **Assess.** Use the CVSS calculator in the advisory to set a severity (for
   example Low) and accept the report.
5. **Private fork.** Click **Start a temporary private fork**, create a branch
   there, make a trivial change (such as a whitespace fix in a doc file) and
   open a pull request inside the private fork. Confirm it is not visible when
   logged out.
6. **Patch release rehearsal.** An admin merges the private pull
   request from the advisory with **Merge pull request(s)**, then walk through
   [releasing.md](releasing.md) for a patch release, preferably in a scratch
   fork, or with a throwaway tag such as `v0.0.0-practice` that you delete
   afterwards. Write the changelog entry with the template above. Do not tag a
   real version for a practice run.
7. **Publish or close.** A published advisory cannot be unpublished, so in the
   real repository close the practice report as *not a vulnerability* instead
   of publishing it. In a scratch fork you can fill in the advisory template,
   publish it and try the credit step.
8. **Write down what was unclear** and update this document.

## Related documents

- [SECURITY.md](../SECURITY.md): what reporters are told.
- [releasing.md](releasing.md): versions, changelog and tagging.
- [self-hosting.md](self-hosting.md): upgrading an installation.
- [CONTRIBUTING.md](../CONTRIBUTING.md): database and security rules for code changes.
