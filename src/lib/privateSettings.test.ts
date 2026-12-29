import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ saved: [] as [string, string[]][], error: {} as Record<string, unknown>, rows: [] as unknown[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: async () => ({ data: db.error[table] ? null : db.rows, error: db.error[table] ?? null }),
      upsert: async (rows: { key: string }[]) => {
        if (db.error[table]) return { error: db.error[table] };
        db.saved.push([table, rows.map((r) => r.key)]);
        return { error: null };
      },
    }),
  },
}));
import { fetchPrivateSettings, saveAdminSettings } from './privateSettings';

const values = { admin_email: 'a@example.com', notify_new_users: 'true' };

describe('private settings', () => {
  beforeEach(() => { Object.assign(db, { saved: [], error: {}, rows: [{ key: 'admin_email', value: 'a@example.com' }] }); });

  it('saves each setting in its own table', async () => {
    expect(await saveAdminSettings(values)).toBeNull();
    expect(db.saved).toEqual([['admin_private_settings', ['admin_email']], ['admin_settings', ['notify_new_users']]]);
  });

  it('never saves the address in the public table when the private one fails', async () => {
    db.error = { admin_private_settings: { code: '42501', message: 'denied' } };
    expect(await saveAdminSettings(values)).toMatchObject({ message: 'denied' });
    expect(db.saved).toEqual([]);
    await expect(fetchPrivateSettings()).rejects.toMatchObject({ code: '42501' });
  });

  it('works as before until the migration has been run', async () => {
    db.error = { admin_private_settings: { code: 'PGRST205', message: 'no table' } };
    expect(await fetchPrivateSettings()).toEqual({});
    expect(await saveAdminSettings(values)).toBeNull();
    expect(db.saved).toEqual([['admin_settings', ['admin_email', 'notify_new_users']]]);
  });
});
