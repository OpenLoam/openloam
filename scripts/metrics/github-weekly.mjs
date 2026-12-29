#!/usr/bin/env node
// Weekly measurement without telemetry: writes one row per ISO week to a CSV.
// Read-only GET calls via `gh api` (no -X/-f/--input). Run once a week; GitHub keeps
// traffic data for only 14 days. The traffic API requires push permission on the repo (otherwise 403).
//
// Usage: node scripts/metrics/github-weekly.mjs [owner/repo] [csv-path] [--skip-existing]
// Default: the repo gh is set to, and .metrics/github-weekly.csv (the directory is gitignored).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildRow, countExternal, upsertCsv, windowDays } from './github-weekly-lib.mjs';

// The only place that calls gh. GET only (gh api is GET when no fields are given).
const gh = (args) => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }));
const api = (path) => gh(['api', path]);

const args = process.argv.slice(2);
const skip = args.includes('--skip-existing');
const [repoArg, csvArg] = args.filter((a) => !a.startsWith('--'));

const repo = repoArg ?? gh(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner;
const csvPath = csvArg ?? '.metrics/github-weekly.csv';
const [owner] = repo.split('/');

const today = new Date();
const days = windowDays(today);
const since = days[0];
const until = days[days.length - 1];

const search = (kind) =>
  api(`search/issues?q=${encodeURIComponent(`repo:${repo} is:${kind} created:${since}..${until} -author:${owner}`)}&per_page=100`).items;

const row = buildRow({
  today,
  views: api(`repos/${repo}/traffic/views`),
  clones: api(`repos/${repo}/traffic/clones`),
  repo: api(`repos/${repo}`),
  external: countExternal([...search('issue'), ...search('pr')], owner),
});

const existing = existsSync(csvPath) ? readFileSync(csvPath, 'utf8') : '';
const { text, action } = upsertCsv(existing, row, skip ? 'skip' : 'replace');
if (action !== 'skipped') {
  mkdirSync(dirname(csvPath), { recursive: true });
  writeFileSync(csvPath, text);
}
console.log(`${repo}: week ${row.week} ${action} in ${csvPath} (window ${since} to ${until})`);
