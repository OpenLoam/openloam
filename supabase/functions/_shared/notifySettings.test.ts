// Deno test: deno test --allow-env supabase/functions/_shared/notifySettings.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { readNotifySettings } from './notifySettings.ts';

type Row = { key: string; value: string };
const db = (tables: Record<string, Row[] | null>) => ({
  from: (table: string) => ({ select: () => ({ in: async (_c: string, keys: string[]) => {
    const rows = tables[table];
    return rows ? { data: rows.filter((r) => keys.includes(r.key)), error: null } : { data: null, error: { code: 'PGRST205' } };
  } }) }),
});
const address = (value: string) => ({ key: 'admin_email', value });
const off = { key: 'notify_new_users', value: 'false' };

Deno.test('the address comes from the private table, the switches from the public one', async () => {
  const tables = { admin_settings: [off, { key: 'site_name', value: 'x' }], admin_private_settings: [address('new@example.com')] };
  assertEquals(await readNotifySettings(db(tables), ['notify_new_users']), { notify_new_users: 'false', admin_email: 'new@example.com' });
});

Deno.test('before the migration the address is still in the public table', async () => {
  assertEquals(await readNotifySettings(db({ admin_settings: [address('old@example.com')], admin_private_settings: null })), { admin_email: 'old@example.com' });
});
