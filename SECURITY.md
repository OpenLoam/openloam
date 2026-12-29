# Security policy

## Reporting a vulnerability

Please do **not** report security problems as public issues, pull requests or discussions.

- **Preferred:** use GitHub's private vulnerability reporting. Open the repository's **Security** tab and choose **Report a vulnerability**. Only the maintainer can see the report.
- **Alternative:** email **security@openloam.org** if you cannot use GitHub. Do not send exploit details to any other address.

Include what is affected (file, function, endpoint or table), how to reproduce it, and what an attacker can gain. Do not access other people's data or run destructive tests against installations you do not own; a local `supabase start` is enough to show most problems.

OpenLoam has a single maintainer. We aim to acknowledge a report within two weeks. If you have not heard back by then, please send a reminder: illness or holidays can delay the answer. You are free to publish your findings 90 days after your report, even if you have not had a reply.

We want to agree on a fix and a disclosure date with you, and credit you in the advisory unless you prefer not to be named. How reports are handled and patch releases are made is described in [docs/security-process.md](docs/security-process.md).

## Supported versions

Security fixes are made for the **latest tagged release** only. Older releases do not get backports: upgrade to the latest release (see "Upgrading" in [docs/self-hosting.md](docs/self-hosting.md)).

## How the data is protected

The Supabase anon key is part of the frontend and therefore public. Anyone can call `/rest/v1/<table>` and `/rest/v1/rpc/<function>` directly, bypassing the user interface. The protection for data lives in the database:

- **Row level security (RLS)** on every table in `public`, with separate policies per operation.
- **Explicit grants.** Default privileges for `anon`, `authenticated` and `PUBLIC` are revoked in the base schema, so every table and function needs its own `GRANT`.
- **`SECURITY DEFINER` functions** set `search_path`, check `is_admin()` (or course ownership) themselves, and have `EXECUTE` revoked from `PUBLIC` and `anon` unless they are meant to be public.
- **Edge functions and `/api` endpoints** verify the caller's Supabase session themselves; webhooks verify their signatures and refuse requests when the signing secret is missing. The service role key is only used server-side.

After every schema change, and after installing, run `supabase/security_audit.sql` in the Supabase SQL Editor and check **Dashboard -> Advisors -> Security Advisor**. The database rules for contributors are in [CONTRIBUTING.md](CONTRIBUTING.md) and [CLAUDE.md](CLAUDE.md).

## Hiding is not access control

Several features only hide things in the user interface. They are useful for presentation, but they do not stop someone who calls the API directly. Know which is which before you rely on them.

- **Instructors and accounts.** An instructor who adds someone to a course by email address sees the name the person has registered with, and so whether they have an account. This is intended: instructors see who is in their courses. The person is always told by email, and only an admin can make someone an instructor.
- **Drip schedule for lessons.** When a module unlocks for an enrolled participant is decided in the browser only. Lesson rows are protected by RLS (admins, participants with an active enrollment in the course, and anyone for lessons marked as free preview in published courses), but an enrolled participant can read lessons in modules that are not unlocked yet by calling the API. The Discord module role is the exception: the edge function `discord-assign-module-role` checks the drip schedule on the server and refuses a locked module.
- **Locked mode ("site closed").** The temporary start page is a curtain, not a lock. Published rows (pages, courses, posts and so on) can still be read through the REST API with the anon key. `/api/og` and `/api/rss` do return 503 while the site is locked. Preview links are stored only as SHA-256 hashes.
- **Turning modules off.** A module that is turned off disappears from menus, admin tabs and its public routes (404 in the frontend). Its data and the `/app/*` pages are not affected, and its tables can still be read wherever RLS allows it.
- **Payments module.** Turned off, the site shows no prices, buy buttons or coupons. New purchases are also refused on the server: the checkout and invoice-order edge functions answer 403 `payments_disabled`. People who have already paid keep their access, and existing payment data is untouched.
- **Team mode.** Turning team mode off only hides the instructor controls in the admin panel. Existing instructors keep their permissions, which RLS enforces. To take access away, remove the instructor role.
- **The `media` storage bucket is public.** Anyone with a file's URL can download it; only listing and uploading are restricted. Do not put paid course material there. Use a private bucket with signed URLs for anything that must stay behind a purchase.
- **`admin_settings` is publicly readable.** Settings can be read with the anon key. Never store secrets or API keys there; use edge function secrets or your hosting provider's environment variables instead.
