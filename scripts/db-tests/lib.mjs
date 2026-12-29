// Pure logic for scripts/db-tests/run.mjs: arguments, the checks before anything is run, and
// how the output of a test is judged. Tested in src/test/dbTests.test.ts.

export const USAGE = 'Usage: npm run test:db -- --container <supabase_db_…> [test name …]';

/** @returns {{ container: string, names: string[] } | { error: string }} */
export function parseArgs(argv) {
  let container = '';
  const names = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--container') container = argv[(i += 1)] ?? '';
    else if (argv[i].startsWith('-')) return { error: `Unknown option: ${argv[i]}` };
    else names.push(argv[i].replace(/^.*\//, '').replace(/\.sql$/, ''));
  }
  if (!container) return { error: 'Choose the database container with --container. There is no default.' };
  if (!/^supabase_db_[A-Za-z0-9_.-]+$/.test(container)) {
    return { error: `"${container}" is not a local Supabase database (supabase_db_<project_id>).` };
  }
  return { container, names };
}

/** Docker itself can point at another machine (DOCKER_HOST or a context). */
export function isLocalDockerHost(host) {
  return /^(unix|npipe):\/\//.test(host.trim());
}

/** What `docker inspect` says about the container: null when it is a running local Supabase database. */
export function containerProblem(info) {
  if (!info) return 'the container does not exist';
  if (!info.State?.Running) return 'the container is not running';
  if (!info.Config?.Labels?.['com.supabase.cli.project']) return 'the container was not started by the Supabase CLI';
  if (!/(^|\/)supabase\/postgres:/.test(info.Config?.Image ?? '')) return 'the container is not a Supabase database';
  return null;
}

/** The tests count rows and expect this repo's schema, so only a fresh database will do. */
export function databaseProblem({ schemaVersion, users }, latestMigration) {
  if (schemaVersion !== latestMigration) {
    return `its schema is ${schemaVersion || 'unknown'}, but the latest migration is ${latestMigration}`;
  }
  if (users !== 0) return `it has ${users} user account(s); the tests need a fresh database`;
  return null;
}

/** Blanks comments, strings and $$ bodies, so that only the top-level SQL and psql commands remain. */
export function maskSql(sql) {
  const token = /--[^\n]*|\/\*[\s\S]*?\*\/|\b[eE]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|(\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?\1/g;
  return sql.replace(token, (hit) => (hit.startsWith('--') || hit.startsWith('/*') ? ' ' : "''"));
}

/** Reasons why a test file could change the database for good. Empty = safe to run. */
export function transactionProblems(sql) {
  const problems = [];
  const lines = maskSql(sql).split('\n');
  // Only the psql commands that store a value are allowed: others can connect elsewhere, run a shell or
  // read files. Lower-case names only, since the upper-case ones steer psql itself (ON_ERROR_STOP).
  const rest = lines.filter((line) => !/^\\set [a-z]\w* [^\\]*$/.test(line)).join('\n').replace(/\\gset[ \t]*$/gm, ';');
  if (rest.includes('\\')) problems.push('uses a psql command other than \\set and \\gset');
  const statements = rest.split(';').map((s) => s.trim().replace(/\s+/g, ' ').toUpperCase()).filter(Boolean);
  if (statements[0] !== 'BEGIN') problems.push('does not start with BEGIN;');
  if (statements.at(-1) !== 'ROLLBACK' || !/;\s*$/.test(rest)) problems.push('does not end with ROLLBACK;');
  const between = statements.slice(1, -1);
  if (between.some((s) => /^(BEGIN|START TRANSACTION|COMMIT|END|ABORT|PREPARE TRANSACTION)\b/.test(s)
    || (/^ROLLBACK\b/.test(s) && !/^ROLLBACK (WORK |TRANSACTION )?TO\b/.test(s)))) {
    problems.push('starts or ends a transaction in the middle');
  }
  return problems;
}

/** @returns {{ passed: boolean, checks: number, reason: string }} */
export function judge({ status, stdout, stderr }) {
  const checks = (stderr.match(/NOTICE: {2}OK\b/g) ?? []).length;
  const error = stderr.split('\n').find((line) => /\b(ERROR|FATAL|PANIC): /.test(line));
  const lastTag = stdout.trim().split('\n').at(-1);
  let reason = '';
  if (error) reason = error.trim();
  else if (status !== 0) reason = `psql ended with ${status === null ? 'a timeout or signal' : `exit code ${status}`}. ${stderr.trim().split('\n').at(-1)}`.trim();
  else if (checks === 0) reason = 'no "OK …" was printed, so nothing was checked';
  else if (lastTag !== 'ROLLBACK') reason = 'the run did not finish with ROLLBACK';
  return { passed: reason === '', checks, reason };
}
