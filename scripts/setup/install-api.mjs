// HTTP clients for the setup script: Supabase Management API, Supabase Auth admin,
// PostgREST (admin_settings), Vercel and Stripe. `fetch` is passed in as a parameter so everything
// can be tested with a mock. Error messages hold the status and a shortened response, never the
// request headers (where the tokens are).

export class ApiError extends Error {
  constructor(service, method, path, status, body, hint) {
    const answer = `${service} ${method} ${path} answered ${status}${body ? `: ${String(body).slice(0, 300)}` : ''}`;
    super(hint ? `${hint}\n  (${answer})` : answer);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

// What to do when a service does not accept the token. Shown before the raw answer, which is of
// little help on its own ("JWT could not be decoded").
const SUPABASE_TOKEN_HINT = `Supabase did not accept the access token.
  - Use a personal access token. It starts with sbp_. A project's API key or database password does not work here.
  - Create one at https://supabase.com/dashboard/account/tokens, signed in to the account that has your organization.
  - Copy the whole token. It may also have expired or been deleted; then create a new one.`;
const VERCEL_TOKEN_HINT = `Vercel did not accept the token.
  - Create one at https://vercel.com/account/settings/tokens and copy the whole token.
  - Give it access to the account or team where the site is to be, and check that it has not expired.`;

// Says whether the token has the right form, never what it holds
const supabaseHint = (token) => (status) => {
  if (status !== 401) return undefined;
  return String(token).startsWith('sbp_') ? SUPABASE_TOKEN_HINT : `${SUPABASE_TOKEN_HINT}\n  What you pasted does not start with sbp_, so it is another kind of key.`;
};
// Vercel answers 403 with invalidToken for a token it does not know; other 403s have other causes
const vercelHint = (status, data) => (status === 401 || (status === 403 && data?.error?.invalidToken === true) ? VERCEL_TOKEN_HINT : undefined);

async function call(fetchFn, service, base, { method = 'GET', path, headers = {}, json, form, okStatus, hint }) {
  const init = { method, headers: { ...headers } };
  if (json !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(json);
  } else if (form) {
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
    init.body = new URLSearchParams(form).toString();
  }
  const res = await fetchFn(`${base}${path}`, init);
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  const accepted = okStatus ? okStatus.includes(res.status) : res.status >= 200 && res.status < 300;
  if (!accepted) throw new ApiError(service, method, path, res.status, typeof data === 'string' ? data : JSON.stringify(data), hint?.(res.status, data));
  return { status: res.status, data };
}

// ── Supabase Management API ─────────────────────────────────────────────────

export function createSupabaseApi({ token, fetch: f = fetch, baseUrl = 'https://api.supabase.com' }) {
  const auth = { authorization: `Bearer ${token}` };
  const req = (opts) => call(f, 'Supabase', baseUrl, { ...opts, hint: supabaseHint(token), headers: { ...auth, ...(opts.headers ?? {}) } });
  return {
    listOrganizations: async () => (await req({ path: '/v1/organizations' })).data,
    listProjects: async () => (await req({ path: '/v1/projects' })).data,
    createProject: async (body) => (await req({ method: 'POST', path: '/v1/projects', json: body })).data,
    getProject: async (ref) => (await req({ path: `/v1/projects/${ref}` })).data,
    getApiKeys: async (ref) => (await req({ path: `/v1/projects/${ref}/api-keys` })).data,
    getAuthConfig: async (ref) => (await req({ path: `/v1/projects/${ref}/config/auth` })).data,
    patchAuthConfig: async (ref, body) => (await req({ method: 'PATCH', path: `/v1/projects/${ref}/config/auth`, json: body })).data,
    // Runs SQL as the project owner. The response is a list of rows (objects).
    query: async (ref, sql) => (await req({ method: 'POST', path: `/v1/projects/${ref}/database/query`, json: { query: sql } })).data,
    deleteProject: async (ref) => (await req({ method: 'DELETE', path: `/v1/projects/${ref}` })).data,
  };
}

// ── Supabase Auth (admin) and PostgREST with the service role──────────────────

export function createProjectApi({ url, serviceKey, anonKey, fetch: f = fetch }) {
  const svc = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };
  return {
    // Creates the user without a password. If the email already exists, Auth answers 422 (email_exists).
    createUser: async (email) => {
      const r = await call(f, 'Supabase Auth', url, { method: 'POST', path: '/auth/v1/admin/users', headers: svc, json: { email, email_confirm: true }, okStatus: [200, 201, 422] });
      if (r.status === 422) {
        const code = r.data?.error_code ?? r.data?.code;
        if (code && code !== 'email_exists') throw new ApiError('Supabase Auth', 'POST', '/auth/v1/admin/users', 422, JSON.stringify(r.data));
        return { created: false };
      }
      return { created: true, id: r.data?.id };
    },
    // Sends a recovery email (the user chooses a password). A public endpoint; the anon key is enough.
    sendRecovery: async (email, redirectTo) => {
      await call(f, 'Supabase Auth', url, { method: 'POST', path: `/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, headers: { apikey: anonKey }, json: { email } });
    },
    // Inserts missing rows; existing ones (such as ones changed in the admin) are left alone.
    insertSettingsIfMissing: async (rows) => {
      await call(f, 'PostgREST', url, {
        method: 'POST',
        path: '/rest/v1/admin_settings?on_conflict=key',
        headers: { ...svc, prefer: 'resolution=ignore-duplicates,return=minimal' },
        json: rows,
      });
    },
    // Writes one row even if it exists. Only for values that mirror something the script itself sets.
    setSetting: async (row) => {
      await call(f, 'PostgREST', url, {
        method: 'POST',
        path: '/rest/v1/admin_settings?on_conflict=key',
        headers: { ...svc, prefer: 'resolution=merge-duplicates,return=minimal' },
        json: [row],
      });
    },
  };
}

// ── Vercel ──────────────────────────────────────────────────────────────────

export function createVercelApi({ token, team, fetch: f = fetch, baseUrl = 'https://api.vercel.com' }) {
  const auth = { authorization: `Bearer ${token}` };
  const q = (extra = '') => {
    const params = new URLSearchParams(extra);
    if (team) params.set(team.startsWith('team_') ? 'teamId' : 'slug', team);
    const s = params.toString();
    return s ? `?${s}` : '';
  };
  const req = (opts) => call(f, 'Vercel', baseUrl, { ...opts, hint: vercelHint, headers: auth });
  return {
    getProject: async (name) => {
      const r = await req({ path: `/v9/projects/${encodeURIComponent(name)}${q()}`, okStatus: [200, 404] });
      return r.status === 404 ? null : r.data;
    },
    // The project's environment variables with decrypted values (to see which Supabase project it points at)
    listEnv: async (projectId) => {
      const r = await req({ path: `/v10/projects/${projectId}/env${q('decrypt=true')}` });
      return Array.isArray(r.data?.envs) ? r.data.envs : [];
    },
    // One variable with its decrypted value. listEnv may still return encrypted values despite
    // decrypt=true (seen Dec 2026), so the check of VITE_SUPABASE_URL reads it here when needed.
    getEnvValue: async (projectId, envId) => {
      const r = await req({ path: `/v1/projects/${projectId}/env/${encodeURIComponent(envId)}${q()}` });
      return typeof r.data?.value === 'string' ? r.data.value : null;
    },
    createProject: async (body) => (await req({ method: 'POST', path: `/v11/projects${q()}`, json: body })).data,
    // upsert=true lets the same run be repeated without duplicates
    upsertEnv: async (projectId, vars) =>
      (await req({ method: 'POST', path: `/v10/projects/${projectId}/env${q('upsert=true')}`, json: vars })).data,
    // 409 = the domain is already on the project
    addDomain: async (projectId, name) => {
      const r = await req({ method: 'POST', path: `/v10/projects/${projectId}/domains${q()}`, json: { name }, okStatus: [200, 201, 409] });
      return { existed: r.status === 409, verified: r.data?.verified ?? false, verification: r.data?.verification ?? [] };
    },
    deleteProject: async (idOrName) => (await req({ method: 'DELETE', path: `/v9/projects/${encodeURIComponent(idOrName)}${q()}`, okStatus: [200, 204, 404] })).status,
  };
}

// ── Stripe ──────────────────────────────────────────────────────────────────

// Creates a webhook endpoint if none with the same address exists. Stripe only returns the signing
// secret (`secret`) in the response to the creation; if the endpoint exists it cannot be read again.
export function createStripeApi({ key, fetch: f = fetch, baseUrl = 'https://api.stripe.com' }) {
  const auth = { authorization: `Bearer ${key}` };
  return {
    findWebhook: async (url) => {
      const r = await call(f, 'Stripe', baseUrl, { path: '/v1/webhook_endpoints?limit=100', headers: auth });
      return (r.data?.data ?? []).find((e) => e.url === url) ?? null;
    },
    createWebhook: async (url, events) => {
      const form = [['url', url], ...events.map((e) => ['enabled_events[]', e])];
      const r = await call(f, 'Stripe', baseUrl, { method: 'POST', path: '/v1/webhook_endpoints', headers: auth, form });
      return r.data;
    },
  };
}
