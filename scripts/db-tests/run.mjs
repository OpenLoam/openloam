// Runs the SQL tests in supabase/tests/ against a local throwaway database.
//
//   npm run test:db -- --container supabase_db_<project_id>                 all tests
//   npm run test:db -- --container supabase_db_<project_id> certificates    only the named ones
//
// How to start such a database: supabase/README.md. The script only runs inside a local container
// started by the Supabase CLI, with this repo's latest migration and no user accounts, and refuses
// everything else. Every test must be one transaction that is rolled back. The check for that catches
// mistakes, not a file written to get around it. All tests run even if one fails.
// Exit 0 = all passed, 1 = a test failed, 2 = wrong usage or a database it refuses.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerProblem, databaseProblem, isLocalDockerHost, judge, parseArgs, transactionProblems, USAGE } from './lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const testDir = join(root, 'supabase/tests');

function refuse(message) {
  console.error(message);
  process.exit(2);
}

function docker(args, input) {
  return spawnSync('docker', args, { input, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
}

const args = parseArgs(process.argv.slice(2));
if ('error' in args) refuse(`${args.error}\n${USAGE}`);
const { container, names } = args;

const all = readdirSync(testDir).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();
const unknown = names.filter((n) => !all.includes(n));
if (unknown.length) refuse(`No such test in supabase/tests/: ${unknown.join(', ')}`);
const selected = names.length ? all.filter((n) => names.includes(n)) : all;
if (!selected.length) refuse('No tests found in supabase/tests/.');

const host = process.env.DOCKER_HOST || docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).stdout || '';
if (!isLocalDockerHost(host)) refuse(`Docker is not running on this computer (${host.trim() || 'no answer from docker'}).`);

const inspected = docker(['container', 'inspect', container]);
const notContainer = containerProblem(inspected.status === 0 ? JSON.parse(inspected.stdout)[0] : null);
if (notContainer) refuse(`Refuses to use ${container}: ${notContainer}.`);

// The socket inside the container: psql cannot end up at another host.
const psql = (sql, ...flags) => docker(['exec', '-i', '-e', 'PGOPTIONS=-c statement_timeout=60s -c lock_timeout=10s', container,
  'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'postgres', '-X', '-v', 'ON_ERROR_STOP=1', ...flags, '-f', '-'], sql);

const latest = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort().at(-1).slice(0, 14);
const state = psql("SELECT (SELECT value FROM public.admin_settings WHERE key = 'schema_version'), (SELECT count(*) FROM auth.users);", '-At');
if (state.status !== 0) refuse(`Refuses to use ${container}: it does not have this project's schema.\n${state.stderr.trim()}`);
const [schemaVersion, users] = state.stdout.trim().split('|');
const notFresh = databaseProblem({ schemaVersion, users: Number(users) }, latest);
if (notFresh) refuse(`Refuses to use ${container}: ${notFresh}.`);

console.log(`Running ${selected.length} test file(s) in ${container}, schema ${schemaVersion}\n`);
const failed = [];
let checks = 0;
for (const name of selected) {
  const sql = readFileSync(join(testDir, `${name}.sql`), 'utf8');
  const unsafe = transactionProblems(sql);
  const result = unsafe.length
    ? { passed: false, checks: 0, reason: `not run: the file ${unsafe.join(', and ')}` }
    : judge(psql(sql));
  checks += result.checks;
  console.log(`${result.passed ? 'ok  ' : 'FAIL'} ${name} (${result.checks} checks)`);
  if (!result.passed) failed.push({ name, reason: result.reason });
}

console.log(`\n${selected.length - failed.length} of ${selected.length} test files passed, ${checks} checks.`);
if (failed.length) {
  console.log(`\nFailed:\n${failed.map((f) => `  ${f.name}: ${f.reason}`).join('\n')}`);
  process.exit(1);
}
