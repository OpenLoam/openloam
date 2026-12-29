// Pure helper functions for scripts/metrics/github-weekly.mjs (weekly measurement without telemetry).
// Tested in src/test/githubWeekly.test.ts. No calls are made here: fetching happens in the main script.

export const COLUMNS = [
  'week',
  'date',
  'views',
  'unique_visitors',
  'clones',
  'unique_cloners',
  'stars',
  'forks',
  'open_issues',
  'external_issues_7d',
  'external_prs_7d',
];

const DAY_MS = 24 * 60 * 60 * 1000;

// ISO 8601 week ("2026-W50") for a date, in UTC
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  d.setUTCDate(d.getUTCDate() + 4 - day); // the Thursday of the same week decides the year
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export const isoDate = (date) => date.toISOString().slice(0, 10);

// The seven full days before `today` (UTC) as "YYYY-MM-DD", oldest first. Today is incomplete and not counted.
export function windowDays(today) {
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Array.from({ length: 7 }, (_, i) => isoDate(new Date(base - (7 - i) * DAY_MS)));
}

// Sums the daily entries from traffic/views or traffic/clones for the window.
// Uniques are counted per day and summed, so it is an upper bound: the same person on another day counts again.
export function sumTraffic(days, series) {
  const allowed = new Set(days);
  let count = 0;
  let uniques = 0;
  for (const entry of series ?? []) {
    const day = String(entry.timestamp ?? '').slice(0, 10);
    if (!allowed.has(day)) continue;
    count += Number(entry.count) || 0;
    uniques += Number(entry.uniques) || 0;
  }
  return { count, uniques };
}

// "From others": not the repo owner and not a bot.
export function isExternalAuthor(user, owner) {
  if (!user || !user.login) return false;
  if (user.login.toLowerCase() === String(owner).toLowerCase()) return false;
  if (user.type === 'Bot' || user.login.endsWith('[bot]')) return false;
  return true;
}

// items = response from search/issues (pull requests have the field pull_request); splits into issues and PRs from others
export function countExternal(items, owner) {
  let issues = 0;
  let prs = 0;
  for (const item of items ?? []) {
    if (!isExternalAuthor(item.user, owner)) continue;
    if (item.pull_request) prs += 1;
    else issues += 1;
  }
  return { issues, prs };
}

export function buildRow({ today, views, clones, repo, external }) {
  const days = windowDays(today);
  const v = sumTraffic(days, views?.views);
  const c = sumTraffic(days, clones?.clones);
  return {
    week: isoWeek(today),
    date: isoDate(today),
    views: v.count,
    unique_visitors: v.uniques,
    clones: c.count,
    unique_cloners: c.uniques,
    stars: repo?.stargazers_count ?? 0,
    forks: repo?.forks_count ?? 0,
    open_issues: repo?.open_issues_count ?? 0,
    external_issues_7d: external.issues,
    external_prs_7d: external.prs,
  };
}

export const toCsvLine = (row) => COLUMNS.map((k) => String(row[k] ?? '')).join(',');

// Inserts the row into the CSV text. If the week already exists the row is replaced (or left untouched with mode 'skip').
// Returns { text, action: 'added' | 'replaced' | 'skipped' }.
export function upsertCsv(text, row, mode = 'replace') {
  const header = COLUMNS.join(',');
  const lines = String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && l !== header);
  const idx = lines.findIndex((l) => l.split(',')[0] === row.week);
  let action = 'added';
  if (idx >= 0) {
    if (mode === 'skip') return { text: [header, ...lines].join('\n') + '\n', action: 'skipped' };
    lines[idx] = toCsvLine(row);
    action = 'replaced';
  } else {
    lines.push(toCsvLine(row));
  }
  lines.sort(); // "2026-W05" sorts correctly as text
  return { text: [header, ...lines].join('\n') + '\n', action };
}
