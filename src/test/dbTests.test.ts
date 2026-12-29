import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  containerProblem, databaseProblem, isLocalDockerHost, judge, parseArgs, transactionProblems,
} from '../../scripts/db-tests/lib.mjs';

const TESTS = join(__dirname, '../../supabase/tests');

describe('the SQL tests in supabase/tests', () => {
  it.each(readdirSync(TESTS).filter((f) => f.endsWith('.sql')))('%s is one transaction that is rolled back', (file) => {
    expect(transactionProblems(readFileSync(join(TESTS, file), 'utf8'))).toEqual([]);
  });
});

describe('transactionProblems', () => {
  const body = "\\set anna '''a''; COMMIT'\nBEGIN;\nDO $$ BEGIN PERFORM 1; END $$; -- COMMIT;\nSELECT 'it''s; COMMIT;', $q$ROLLBACK;$q$;\nROLLBACK;\n";

  it('ignores comments, strings and function bodies', () => {
    expect(transactionProblems(body)).toEqual([]);
    expect(transactionProblems('BEGIN;\nSELECT 1 AS a \\gset\nROLLBACK;')).toEqual([]);
    expect(transactionProblems('BEGIN; SAVEPOINT a; ROLLBACK TO a; ROLLBACK;')).toEqual([]);
  });

  it.each([
    ['no BEGIN', 'SELECT 1; ROLLBACK;'],
    ['no ROLLBACK', 'BEGIN; SELECT 1;'],
    ['a ROLLBACK that is never run', 'BEGIN; SELECT 1; ROLLBACK'],
    ['COMMIT at the end', 'BEGIN; SELECT 1; COMMIT;'],
    ['COMMIT in the middle', 'BEGIN; SELECT 1; commit; SELECT 2; ROLLBACK;'],
    ['END in the middle', 'BEGIN; END; INSERT INTO t VALUES (1); ROLLBACK;'],
    ['ROLLBACK in the middle', 'BEGIN; ROLLBACK; INSERT INTO t VALUES (1); ROLLBACK;'],
    ['statements after ROLLBACK', 'BEGIN; ROLLBACK; INSERT INTO t VALUES (1);'],
    ['another connection', 'BEGIN;\n\\connect other\nROLLBACK;'],
    ['a shell command', 'BEGIN;\n\\! ls\nROLLBACK;'],
    ['a psql command after a statement', 'BEGIN;\nSELECT 1 \\gexec\nROLLBACK;'],
    ['errors switched off', 'BEGIN;\n\\set ON_ERROR_STOP off\nROLLBACK;'],
  ])('refuses %s', (_, sql) => {
    expect(transactionProblems(sql)).not.toEqual([]);
  });
});

describe('judge', () => {
  const good = { status: 0, stdout: 'BEGIN\nDO\nROLLBACK\n', stderr: 'psql:<stdin>:9: NOTICE:  OK 1 a\nNOTICE:  OK 2 b\n' };

  it('passes a run with checks and a rollback', () => {
    expect(judge(good)).toEqual({ passed: true, checks: 2, reason: '' });
  });

  it.each([
    ['an SQL error', { status: 3, stderr: `${good.stderr}ERROR:  FAIL 3` }],
    ['an SQL error even with exit code 0', { stderr: `${good.stderr}psql:<stdin>:12: ERROR:  FAIL 3` }],
    ['a run without checks', { stderr: 'NOTICE:  something else\n' }],
    ['an exit code without an error line', { status: 1 }],
    ['a timeout', { status: null }],
    ['a run that stopped before the rollback', { stdout: 'BEGIN\nDO\n' }],
  ])('fails %s', (_, change) => {
    const result = judge({ ...good, ...change });
    expect(result.passed).toBe(false);
    expect(result.reason).not.toBe('');
  });
});

describe('which database is accepted', () => {
  const info = {
    State: { Running: true },
    Config: { Image: 'public.ecr.aws/supabase/postgres:17.6.1', Labels: { 'com.supabase.cli.project': 'x' } },
  };

  it('needs an explicit local Supabase container', () => {
    expect(parseArgs(['--container', 'supabase_db_x', 'supabase/tests/gallring.sql'])).toEqual({ container: 'supabase_db_x', names: ['gallring'] });
    expect(parseArgs([])).toHaveProperty('error');
    expect(parseArgs(['--container'])).toHaveProperty('error');
    expect(parseArgs(['--container', 'other_postgres'])).toHaveProperty('error');
    expect(parseArgs(['--container', 'postgresql://postgres@db.example.com/postgres'])).toHaveProperty('error');
    expect(parseArgs(['--container', 'supabase_db_x', '--remote'])).toHaveProperty('error');
  });

  it('refuses Docker on another machine', () => {
    expect(isLocalDockerHost('unix:///var/run/docker.sock\n')).toBe(true);
    expect(isLocalDockerHost('ssh://user@server')).toBe(false);
    expect(isLocalDockerHost('tcp://10.0.0.1:2375')).toBe(false);
    expect(isLocalDockerHost('')).toBe(false);
  });

  it('refuses other containers', () => {
    expect(containerProblem(info)).toBeNull();
    expect(containerProblem(null)).not.toBeNull();
    expect(containerProblem({ ...info, State: { Running: false } })).not.toBeNull();
    expect(containerProblem({ ...info, Config: { ...info.Config, Labels: {} } })).not.toBeNull();
    expect(containerProblem({ ...info, Config: { ...info.Config, Image: 'postgres:17' } })).not.toBeNull();
  });

  it('refuses an old schema and a database in use', () => {
    expect(databaseProblem({ schemaVersion: '2', users: 0 }, '2')).toBeNull();
    expect(databaseProblem({ schemaVersion: '1', users: 0 }, '2')).toContain('latest migration is 2');
    expect(databaseProblem({ schemaVersion: '2', users: 3 }, '2')).toContain('fresh');
    expect(databaseProblem({ schemaVersion: '2', users: NaN }, '2')).not.toBeNull();
  });
});
