# Stripe platform contract (v1)

What a **platform** must implement so that an installation of this software can take payments through Stripe Connect instead of its own Stripe keys. It is generic: any platform that follows this document works, not only one particular service. The version is part of every path (`/v1`).

How an installation is set up: [`docs/self-hosting.md`](self-hosting.md#stripe-own-keys-or-via-a-platform).

The installation side is implemented in `supabase/functions/_shared/platformSignature.ts`, `_shared/platformClient.ts`, `_shared/stripeOps.ts`, `stripe-connect/` and `stripe-connect-webhook/`, and in the setup script (`scripts/setup/install-lib.mjs`).

## 1. Common rules

- **Base URL:** `STRIPE_PLATFORM_URL`, `https` only, without query, fragment or credentials.
- **Credentials:** the platform issues each installation an `installation_id` and a secret of at least 32 random bytes. The secret can be rotated. During a rotation the platform signs with both secrets and accepts both. The installation holds the new one in `STRIPE_PLATFORM_SECRET_NEXT`.
- **Calls from the installation** carry two headers:
  - `X-Platform-Installation: <installation_id>`
  - `X-Platform-Signature: t=<unix seconds>,v1=<hex>`, where
    `v1 = HMAC_SHA256(secret, "${t}.${METHOD}.${path}.${sha256hex(body)}")`.

  `path` is without the base URL and without a query. `body` is the exact bytes sent, and an empty body hashes the empty string. The secret is used as UTF-8 text.
- **Calls from the platform** (forwarded events) carry the same headers, but `v1 = HMAC_SHA256(secret, "${t}.${rawBody}")`.
- **Tolerance:** 300 seconds in both directions. A header may contain several `v1` values (rotation): one valid value is enough. Compare in constant time.
- **Format:** JSON in UTF-8. Errors look like `{ "error": { "code": "...", "message": "...", "stripe": { "type", "code", "decline_code"? } } }` with a relevant HTTP status. Pass Stripe errors on with Stripe's type and code, without the platform's internal details.
- **Account:** the platform determines the connected account from its own record for the `installation_id`. The `account_id` in a call is only a consistency check. A mismatch gives 409 `account_mismatch`.
- **Idempotency:** an `Idempotency-Key` header from the installation is passed on to Stripe. Refunds use `refund:<payment id>`.

### How the installation reads errors

- 5xx, 429, a timeout or a non-JSON body ⇒ "platform unavailable". The buyer sees "payment temporarily unavailable". The installation never switches to its own keys on its own.
- 4xx ⇒ only `account_mismatch` and Stripe errors (status 400 or 402 with `stripe` set) are understood. Every other 4xx, for example 401 after a wrong secret or a clock that is off, is treated as "platform unavailable". The optional `retrieve` call also understands 404, 405 and 501, see [section 2](#reading-the-status-of-a-payment).

## 2. Endpoints the platform provides

| Method and path | Body | Response | Notes |
|---|---|---|---|
| `GET /v1/ping` | – | `{ ok, platform_name, installation_id, modes: ["test","live"], webhook_url?, application_fee? }` | Checks the secret. `platform_name` and `application_fee` (the fee model in plain text) are shown in the admin and in the privacy policy. If `webhook_url` is given, the setup script warns when it is not `<SUPABASE_URL>/functions/v1/stripe-connect-webhook`. |
| `POST /v1/connect/start` | `{ state, return_url, mode }` | `{ authorize_url }` (`https`) | `return_url` must be registered for the installation or be exactly `<SUPABASE_URL>/functions/v1/stripe-connect`. The platform stores `state` and its own OAuth state, then sends the admin to Stripe with its own `client_id`, `scope=read_write` and a fixed callback. `mode` is `test` or `live`. |
| *(browser)* the platform's callback | – | `302 <return_url>?state=<state>&code=<one-time code>`, or `&error=access_denied` (or another error) | The platform exchanges Stripe's `code` for the account with its own key, once (Stripe revokes the connection if a code is used twice). It then issues its own one-time code, valid for at most 5 minutes. |
| `POST /v1/connect/complete` | `{ code }` | `{ account_id, livemode, scope }` | One-time. A wrong installation or a used code gives 400 `invalid_code`. `account_id` matches `^acct_[A-Za-z0-9]+$`. |
| `GET /v1/connect/status` | – | `{ account_id \| null, livemode, charges_enabled?, details_submitted?, tax_settings_status? }` | Optional fields may be missing. |
| `POST /v1/connect/disconnect` | `{ account_id }` | `{ ok: true }` | The platform calls Stripe's `oauth/deauthorize` and stops forwarding events. |
| `POST /v1/stripe/checkout-sessions` | `{ account_id, params }` | `{ id, url, expires_at, livemode }` | `params` are Stripe Checkout parameters for API version `2023-10-16`. The platform **must** accept the fields the installation uses today: `mode`, `line_items[].price_data`, `customer_email`, `metadata`, `success_url`, `cancel_url`, `locale`, `automatic_tax`, `expires_at`, and the fields set in `courseCharge.ts` and `serviceCharge.ts`. It **may** reject other fields and add `payment_intent_data.application_fee_amount` according to the fee model in `ping`. It must **not** change amounts, currency, `metadata` or URLs. The installation only accepts an `id` starting with `cs_`, an `https` `url`, and a `livemode` that matches the connection. |
| `POST /v1/stripe/checkout-sessions/{id}/expire` | `{ account_id }` | `{ ok: true }` | |
| `POST /v1/stripe/checkout-sessions/{id}/retrieve` | `{ account_id }` | `{ id, status, payment_status, url, amount_total, currency, payment_intent, livemode }` | **Optional**, added after v1 was first published. The session as Stripe has it now, with Stripe's own values: `status` is `open`, `complete` or `expired`, `url` is set only while it is open, `amount_total` is in the smallest unit of the currency and `payment_intent` is the id, not the object. Only for sessions on the installation's own account. A session Stripe does not know gives Stripe's error with `stripe.code` `resource_missing`, status 400 or 404. See below. |
| `POST /v1/stripe/refunds` | `{ account_id, payment_intent, amount? }` | `{ id, status }` | A full refund when `amount` is missing, which is how the installation calls it today. |

### Reading the status of a payment

The installation uses `retrieve` for a card payment of instructor fees that was left halfway, for example when an event never arrived. With the answer it can continue an open payment, record a paid one and release an expired one.

- The installation accepts an answer only if `id` is the session it asked about, `livemode` matches the connection, and a paid session has `amount_total`, `currency` and `payment_intent`. Anything else is treated as "platform unavailable", and nothing is changed.
- A platform without this endpoint must answer 404, 405 or 501 without `stripe`. The payment can then be cancelled, through `expire`, but not continued.

## 3. Endpoint the installation provides

| Method and path | Body | Response |
|---|---|---|
| `POST <SUPABASE_URL>/functions/v1/stripe-connect-webhook` | Stripe's event JSON **unchanged**, including `account` and `livemode` | 2xx means delivered. Anything else: the platform retries with backoff for at least 72 hours, as Stripe does. |

- Forward only events whose `account` is the installation's connected account.
- Forward only these types:
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `checkout.session.expired`
  - `refund.created`
  - `charge.refunded`
  - `account.application.deauthorized`
- Order is not guaranteed. The installation tolerates reordering and duplicates (it logs event ids).

The installation answers as follows:

| Response | When |
|---|---|
| 401 | Wrong installation or signature |
| 400 | Wrong account or `livemode`, or a body that is not an event |
| 200 (ignored) | The installation is no longer connected |
| 503 | The installation has no platform configured |

## 4. Test vectors

The fixed vectors live in [`supabase/functions/_shared/platformSignature.vectors.json`](../supabase/functions/_shared/platformSignature.vectors.json). The platform's own tests should run the same file. The vectors were computed independently with `openssl`.

| Key | Contents |
|---|---|
| `secret`, `secretNext`, `t` | The two secrets (rotation) and the timestamp all vectors use |
| `requests[]` | Calls from the installation: `method`, `path`, `body`, `bodySha256`, the expected `v1`, and in one case `v1WithSecretNext` |
| `events[]` | Events from the platform: `body` (with non-ASCII characters), `v1` and `v1WithSecretNext` |
| `verification[]` | Cases a receiver must accept or reject. `header` is the full signature header, `now` is the receiver's clock and `expect` is `ok` or the reason. |

The `verification[]` cases cover:
- two `v1` values where the first is wrong
- a timestamp 301 seconds old
- a timestamp exactly at the 300-second limit
- a body with one character changed
- a call signed for another path
- a malformed header

The reasons the installation uses are `malformed_header`, `timestamp_out_of_tolerance` and `signature_mismatch`.

These tests run the vectors:
- `supabase/functions/_shared/platformSignature.test.ts` (Deno, the installation's signing and verification)
- `src/test/installLib.test.ts` (the setup script's Node implementation)

## 5. Changing the contract

A change that a platform built against v1 would not understand gets a new path version (`/v2`). Adding optional response fields, and new endpoints that the installation only calls when they exist, does not need a new version. Update this document, the vectors and both test files in the same pull request.
