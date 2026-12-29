// Settings for notices to admin. The address and the Discord channel are in `admin_private_settings`, which only admin
// can read; the switches are in `admin_settings`. Before migration 20261228120000 everything is in the latter.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

export const PRIVATE_NOTIFY_KEYS = ['admin_email', 'discord_admin_channel_id'] as const;

export type NotifySettingRow = { key: string; value: string };

/** The private table wins. Rows from the public one are only there before the migration. */
export function mergeNotifySettings(open: NotifySettingRow[] | null | undefined, secret: NotifySettingRow[] | null | undefined): Record<string, string> {
  return Object.fromEntries([...(open ?? []), ...(secret ?? [])].map((r) => [r.key, r.value]));
}

/** The address, the channel and the given switches. A table that can't be read counts as empty: no notice is sent. */
export async function readNotifySettings(db: Db, switches: string[] = []): Promise<Record<string, string>> {
  const [open, secret] = await Promise.all([
    db.from('admin_settings').select('key, value').in('key', [...PRIVATE_NOTIFY_KEYS, ...switches]),
    db.from('admin_private_settings').select('key, value').in('key', [...PRIVATE_NOTIFY_KEYS]),
  ]);
  return mergeNotifySettings(open.data, secret.data);
}
