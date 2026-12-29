import { describe, expect, it } from 'vitest';
import { backupWorkflowSetting, checkWorkflowRuns } from '../../scripts/health/lib.mjs';

type Row = { section: string; name: string; status: string; detail: string };

const run = (conclusion: string) =>
  JSON.stringify({ workflow_runs: [{ conclusion, updated_at: '2026-12-08T01:00:00Z', run_number: 7, html_url: 'https://x/7' }] });

async function exec(env: Record<string, string>, responses: Record<string, { status: number; text: string }>) {
  const rows: Row[] = [];
  const add = (status: string) => (section: string, name: string, detail = '') => rows.push({ section, name, status, detail });
  const urls: string[] = [];
  await checkWorkflowRuns({
    env: { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', ...env },
    get: async (url: string) => {
      urls.push(url);
      const file = Object.keys(responses).find((f) => url.includes(`/workflows/${f}/`));
      return file ? responses[file] : { status: 404, text: '{}' };
    },
    ok: add('ok'),
    fail: add('fail'),
    warn: add('warn'),
  });
  return { rows, urls };
}

const ok200 = { status: 200, text: run('success') };

describe('backupWorkflowSetting', () => {
  it('empty/unset gives the default', () => {
    expect(backupWorkflowSetting(undefined)).toEqual({ file: 'supabase-backup.yml', disabled: false });
    expect(backupWorkflowSetting('  ')).toEqual({ file: 'supabase-backup.yml', disabled: false });
  });
  it.each(['off', 'NONE', 'false', 'no', '-'])('%s turns off', (v) => {
    expect(backupWorkflowSetting(v)).toEqual({ file: null, disabled: true });
  });
  it('another value is the file name', () => {
    expect(backupWorkflowSetting('db-backup.yml')).toEqual({ file: 'db-backup.yml', disabled: false });
  });
});

describe('checkWorkflowRuns', () => {
  it('with backup workflow: as before', async () => {
    const { rows } = await exec({}, { 'deploy-edge-functions.yml': ok200, 'supabase-backup.yml': ok200 });
    expect(rows.map((r) => [r.name, r.status])).toEqual([['Edge function-deploy', 'ok'], ['Backup', 'ok']]);
  });
  it('a red backup still fails', async () => {
    const { rows } = await exec({}, { 'deploy-edge-functions.yml': ok200, 'supabase-backup.yml': { status: 200, text: run('failure') } });
    expect(rows.find((r) => r.name === 'Backup')?.status).toBe('fail');
  });
  it('missing default workflow (404) gives an info row, not a warning', async () => {
    const { rows } = await exec({}, { 'deploy-edge-functions.yml': ok200 });
    const b = rows.find((r) => r.name === 'Backup')!;
    expect(b.status).toBe('ok');
    expect(b.detail).toContain('hoppad över');
    expect(rows.some((r) => r.status === 'warn')).toBe(false);
  });
  it('HEALTH_BACKUP_WORKFLOW=off skips without a call', async () => {
    const { rows, urls } = await exec({ HEALTH_BACKUP_WORKFLOW: 'off' }, { 'deploy-edge-functions.yml': ok200 });
    expect(urls.some((u) => u.includes('supabase-backup'))).toBe(false);
    expect(rows.find((r) => r.name === 'Backup')).toMatchObject({ status: 'ok' });
  });
  it('a custom file name is used, and 404 there is a warning', async () => {
    const good = await exec({ HEALTH_BACKUP_WORKFLOW: 'db.yml' }, { 'deploy-edge-functions.yml': ok200, 'db.yml': ok200 });
    expect(good.rows.find((r) => r.name === 'Backup')?.status).toBe('ok');
    const missing = await exec({ HEALTH_BACKUP_WORKFLOW: 'db.yml' }, { 'deploy-edge-functions.yml': ok200 });
    expect(missing.rows.find((r) => r.name === 'Backup')).toMatchObject({ status: 'warn', detail: 'kunde inte hämtas (HTTP 404)' });
  });
  it('404 on the deploy workflow is still a warning', async () => {
    const { rows } = await exec({}, { 'supabase-backup.yml': ok200 });
    expect(rows.find((r) => r.name === 'Edge function-deploy')?.status).toBe('warn');
  });
});
