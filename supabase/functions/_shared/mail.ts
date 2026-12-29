/**
 * Shared mail interface for all edge functions.
 *
 * The provider is chosen with the env variable MAIL_PROVIDER (default `resend`), so that
 * it can be swapped (SMTP, Scaleway TEM, Mailjet …) without touching each function.
 * Adapters: Resend (API key in RESEND_API_KEY) and Brevo (BREVO_API_KEY).
 *
 * Error handling is deliberately identical to the old direct fetch calls:
 *  - HTTP errors from the provider do NOT throw — the result has `ok: false`, `status`
 *    and `bodyText`, so the call site chooses its own log/response.
 *  - Network errors (fetch throws) propagate as exceptions, just as before.
 *  - A missing API key does not skip the send here (an empty key is sent, the provider
 *    responds 401/403). The pure mail functions check `mailConfigured()` first and answer
 *    503 `integration_not_configured` (`mail`).
 */

export interface MailMessage {
  /** Sender, e.g. "Name <email>". */
  from?:    string;
  /** One recipient or several. Passed on in the form the caller chose. */
  to:       string | string[];
  subject:  string;
  html:     string;
  text?:    string;
  replyTo?: string;
  /** Extra headers, e.g. List-Unsubscribe / List-Unsubscribe-Post. */
  headers?: Record<string, string>;
}

/** The outcome for one mail in a batch. */
export interface MailItem {
  ok:     boolean;
  id?:    string;
  error?: string;
}

export interface MailResult {
  /** true if the provider responded 2xx. For a batch sent one by one: at least one mail was accepted. */
  ok:       boolean;
  /** HTTP status from the provider. */
  status:   number;
  /** Raw response text (for logging and error messages). */
  bodyText: string;
  /** Parsed JSON if the response was JSON, otherwise undefined. */
  data?:    unknown;
  /** sendBatch only: one entry per mail, in the order they were passed in. */
  items?:   MailItem[];
}

export interface MailProvider {
  /** Env variables that must be set for the provider to work (names, never values). */
  readonly requiredEnv: readonly string[];
  send(message: MailMessage): Promise<MailResult>;
  sendBatch(messages: MailMessage[]): Promise<MailResult>;
}

// ── Shared by the adapters ────────────────────────────────────────────────────

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  const message = (value as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : JSON.stringify(value);
}

/** The provider's error message, otherwise the raw response. */
function errorText(res: MailResult): string {
  const body = res.data as { message?: unknown; error?: unknown } | null | undefined;
  const detail = body?.message || body?.error;
  return detail ? asText(detail) : res.bodyText;
}

function failedItems(size: number, error: string): MailItem[] {
  return Array.from({ length: size }, () => ({ ok: false, error }));
}

/** Counts a batch result per mail. A result without `items` counts as all or nothing. */
export function countBatch(
  res: MailResult, size: number,
): { succeeded: number; failed: number; error: string | null } {
  const items = res.items ?? (res.ok ? [] : failedItems(size, errorText(res)));
  const failures = items.filter((item) => !item.ok);
  return {
    succeeded: size - failures.length,
    failed:    failures.length,
    error:     failures.find((item) => item.error)?.error ?? null,
  };
}

// ── Resend ────────────────────────────────────────────────────────────────────

const RESEND_BASE = 'https://api.resend.com';

/** Translates our interface to Resend's field names (omitted fields are not sent). */
function toResendPayload(m: MailMessage): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    from:    m.from,
    to:      m.to,
    subject: m.subject,
    html:    m.html,
  };
  if (m.text    !== undefined) payload.text     = m.text;
  if (m.replyTo !== undefined) payload.reply_to = m.replyTo;
  if (m.headers !== undefined) payload.headers  = m.headers;
  return payload;
}

async function resendRequest(path: string, body: unknown): Promise<MailResult> {
  const res = await fetch(`${RESEND_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY') ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const bodyText = await res.text();
  return { ok: res.ok, status: res.status, bodyText, data: parseJson(bodyText) };
}

/**
 * Resend's batch response is an array [{ id, error }] or { data: [...] }. A 2xx response that
 * cannot be read, or that lacks an entry for a mail, counts as sent.
 */
function resendItems(res: MailResult, size: number): MailItem[] {
  if (!res.ok) return failedItems(size, errorText(res));
  const parsed = res.data as { data?: unknown } | unknown[] | null | undefined;
  const list = Array.isArray(parsed) ? parsed : parsed?.data;
  const entries: unknown[] = Array.isArray(list) ? list : [];
  return Array.from({ length: size }, (_, i): MailItem => {
    const entry = entries[i] as { id?: string; error?: unknown } | null | undefined;
    if (entry?.error) return { ok: false, error: asText(entry.error) };
    return entry?.id ? { ok: true, id: entry.id } : { ok: true };
  });
}

export const resendProvider: MailProvider = {
  requiredEnv: ['RESEND_API_KEY'],
  send:      (message)  => resendRequest('/emails', toResendPayload(message)),
  sendBatch: async (messages) => {
    const res = await resendRequest('/emails/batch', messages.map(toResendPayload));
    return { ...res, items: resendItems(res, messages.length) };
  },
};

// ── Brevo ──────────────────────────────────────────────────────────────

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
/** Brevo rejects longer sender names. */
const BREVO_MAX_NAME = 70;
/** Simultaneous calls when a batch must be sent one by one. */
const BREVO_CONCURRENCY = 5;
/** Retries after 429, and the longest wait per retry (an edge function has limited run time). */
const BREVO_MAX_RETRIES = 2;
const BREVO_MAX_WAIT_SECONDS = 20;

/** `"Name <address>"`, `<address>` or `address` ⇒ Brevo's sender object. */
export function parseSender(from: string): { name?: string; email: string } {
  const match = from.match(/^\s*(.*?)\s*<\s*([^<>]+?)\s*>\s*$/);
  if (!match) return { email: from.trim() };
  const name = match[1].replace(/^"(.*)"$/, '$1').trim().slice(0, BREVO_MAX_NAME);
  return name ? { name, email: match[2] } : { email: match[2] };
}

/** The fields Brevo accepts both at the top level and per version. */
function toBrevoContent(m: MailMessage): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    to:          (Array.isArray(m.to) ? m.to : [m.to]).map((email) => ({ email })),
    subject:     m.subject,
    htmlContent: m.html,
  };
  if (m.text    !== undefined) payload.textContent = m.text;
  if (m.replyTo !== undefined) payload.replyTo     = { email: m.replyTo };
  return payload;
}

function toBrevoPayload(m: MailMessage): Record<string, unknown> {
  const payload = toBrevoContent(m);
  if (m.from    !== undefined) payload.sender  = parseSender(m.from);
  if (m.headers !== undefined) payload.headers = m.headers;
  return payload;
}

async function brevoRequest(body: unknown): Promise<MailResult> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: {
        'api-key': Deno.env.get('BREVO_API_KEY') ?? '',
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });
    const bodyText = await res.text();
    // Rate limited: nothing was sent, so a retry cannot give duplicates.
    if (res.status === 429 && attempt < BREVO_MAX_RETRIES) {
      const reset = Number(res.headers.get('x-sib-ratelimit-reset') ?? '1');
      if (reset >= 0 && reset <= BREVO_MAX_WAIT_SECONDS) {
        await new Promise((resolve) => setTimeout(resolve, reset * 1000));
        continue;
      }
    }
    return { ok: res.ok, status: res.status, bodyText, data: parseJson(bodyText) };
  }
}

/** The daily quota is used up: further calls would give the same answer. */
function brevoOutOfCredits(res: MailResult): boolean {
  return !res.ok && (res.data as { code?: unknown } | null | undefined)?.code === 'not_enough_credits';
}

/** One call with a version per mail. Brevo takes neither `headers` nor `sender` per version. */
async function brevoSendVersions(messages: MailMessage[]): Promise<MailResult> {
  const [first] = messages;
  // Versions inherit the top-level fields. The optional ones are left out, so that the first
  // mail's text or Reply-To never ends up in a mail that has none.
  const { to: _to, replyTo: _replyTo, textContent: _text, ...defaults } = toBrevoPayload(first);
  const res = await brevoRequest({ ...defaults, messageVersions: messages.map(toBrevoContent) });
  if (!res.ok) return { ...res, items: failedItems(messages.length, errorText(res)) };
  const ids = (res.data as { messageIds?: unknown } | null | undefined)?.messageIds;
  const items = messages.map((_, i): MailItem => {
    const id = Array.isArray(ids) ? ids[i] : undefined;
    return typeof id === 'string' ? { ok: true, id } : { ok: true };
  });
  return { ...res, items };
}

/** One call per mail (own headers or different senders), a few at a time. */
async function brevoSendEach(messages: MailMessage[]): Promise<MailResult> {
  const results = new Array<MailResult>(messages.length);
  let networkError: unknown;
  let stopped: MailResult | null = null;
  let next = 0;

  const worker = async () => {
    while (next < messages.length) {
      const i = next++;
      if (stopped) { results[i] = stopped; continue; }
      try {
        results[i] = await brevoRequest(toBrevoPayload(messages[i]));
        if (brevoOutOfCredits(results[i])) stopped = results[i];
      } catch (e) {
        // Must not throw here: mails that were already accepted would be reported as failed.
        networkError ??= e;
        results[i] = { ok: false, status: 0, bodyText: String(e) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BREVO_CONCURRENCY, messages.length) }, worker));

  const accepted = results.find((r) => r.ok);
  if (!accepted && networkError) throw networkError;
  const items = results.map((r): MailItem => {
    if (!r.ok) return { ok: false, error: errorText(r) };
    const id = (r.data as { messageId?: unknown } | null | undefined)?.messageId;
    return typeof id === 'string' ? { ok: true, id } : { ok: true };
  });
  return { ...(accepted ?? results[0]), items };
}

export const brevoProvider: MailProvider = {
  requiredEnv: ['BREVO_API_KEY'],
  send: (message) => brevoRequest(toBrevoPayload(message)),
  sendBatch: async (messages) => {
    if (messages.length === 0) return { ok: true, status: 200, bodyText: '[]', data: [], items: [] };
    const sameEnvelope = messages.every((m) => m.from === messages[0].from && m.headers === undefined);
    return sameEnvelope ? await brevoSendVersions(messages) : await brevoSendEach(messages);
  },
};

// ── Provider selection ─────────────────────────────────────────────────────────

/** The chosen provider's name (MAIL_PROVIDER, trimmed and lower case; default `resend`). */
export function mailProviderName(): string {
  return (Deno.env.get('MAIL_PROVIDER') ?? 'resend').trim().toLowerCase() || 'resend';
}

export function getMailProvider(): MailProvider {
  const name = mailProviderName();
  switch (name) {
    case 'resend':
      return resendProvider;
    case 'brevo':
      return brevoProvider;
    default:
      throw new Error(`Okänd MAIL_PROVIDER: "${name}" (stöds: resend, brevo)`);
  }
}

/**
 * true if mail can be sent: the provider's keys are set, or demo mode is on. Otherwise the
 * caller answers `notConfigured('mail')`. Throws on an unknown MAIL_PROVIDER, like sendMail.
 */
export function mailConfigured(): boolean {
  if (isDemoMode()) return true;
  return getMailProvider().requiredEnv.every((name) => !!Deno.env.get(name)?.trim());
}

/**
 * Demo mode: the edge secret DEMO_MODE=true stops all sending. The mail is logged (without
 * content, only recipient and subject) and the caller gets a successful result, so that the flows
 * (registration, purchase, lead) go through as usual. Without the secret nothing changes.
 * NOTE: Supabase Auth sends its own mail (confirmation, password reset) outside
 * this helper; in the demo project they are turned off in the Auth settings.
 */
export function isDemoMode(): boolean {
  return (Deno.env.get('DEMO_MODE') ?? '').trim().toLowerCase() === 'true';
}

function logSkipped(messages: MailMessage[]): void {
  for (const m of messages) {
    const to = Array.isArray(m.to) ? m.to.join(', ') : m.to;
    console.log(`[demo] Email not sent (DEMO_MODE): to=${to} subject=${m.subject}`);
  }
}

function demoResult(messages: MailMessage[], batch: boolean): MailResult {
  // The batch response imitates Resend's (one entry per mail) so that the count in the caller is correct.
  const data = batch
    ? messages.map(() => ({ id: 'demo-skipped' }))
    : { id: 'demo-skipped' };
  const items = batch ? messages.map((): MailItem => ({ ok: true, id: 'demo-skipped' })) : undefined;
  return { ok: true, status: 200, bodyText: JSON.stringify(data), data, ...(items ? { items } : {}) };
}

const SENDER_MISSING =
  'Avsändaradress saknas: sätt admin_settings.sender_email (Admin → Inställningar) eller ' +
  'edge function-secreten FROM_EMAIL (t.ex. noreply@din-domän).';

/** true if the sender is set but lacks an address (empty `from` or `Name <>`). */
export function senderMissing(from: string | undefined): boolean {
  if (from === undefined) return false;
  return !from.trim() || /<\s*>/.test(from);
}

function senderMissingResult(): MailResult {
  console.error(SENDER_MISSING);
  return { ok: false, status: 0, bodyText: SENDER_MISSING };
}

/**
 * Sends a mail. Throws on network error or unknown provider, not on HTTP error.
 * A missing sender address gives a failed result (ok:false, no call) and is logged, so that
 * flows where mail is a side effect behave as with any other mail failure.
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  if (isDemoMode()) { logSkipped([message]); return demoResult([message], false); }
  if (senderMissing(message.from)) return senderMissingResult();
  return getMailProvider().send(message);
}

/**
 * Sends several mails in one call (a batch). The caller is responsible for the batch size
 * (all functions use 50). The response applies to the whole batch.
 */
export async function sendBatch(messages: MailMessage[]): Promise<MailResult> {
  if (isDemoMode()) { logSkipped(messages); return demoResult(messages, true); }
  if (messages.some(m => senderMissing(m.from))) return senderMissingResult();
  return getMailProvider().sendBatch(messages);
}
