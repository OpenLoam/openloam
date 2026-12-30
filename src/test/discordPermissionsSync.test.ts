import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISCORD_BOT_PERMISSIONS } from '../../scripts/setup/install-lib.mjs';
import { REQUIRED_BOT_PERMISSIONS } from '../../supabase/functions/_shared/discordPermissions';

// The admin's Discord check must ask for the same permissions as the guide tells people to give.
const ROOT = join(import.meta.dirname, '../..');
const GUIDES = {
  en: { file: 'docs/help/en/discord.md', list: /The link asks for exactly these permissions: (.+?)\. The bot/, and: ' and ' },
  sv: { file: 'language-packs/sv/help/discord.md', list: /Länken ber om exakt de här behörigheterna: (.+?)\. Boten/, and: ' och ' },
};

describe('the bot permissions match the Discord guide', () => {
  it.each(Object.entries(GUIDES))('%s', (_lang, { file, list, and }) => {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const names = (list.exec(text)?.[1] ?? '').replace(/ \([^)]*\)/g, '').replace(and, ', ').split(', ');
    expect([...names].sort()).toEqual(REQUIRED_BOT_PERMISSIONS.map((p) => p.name).sort());

    const inviteBits = Number(/scope=bot&permissions=(\d+)/.exec(text)?.[1]);
    expect(REQUIRED_BOT_PERMISSIONS.reduce((sum, p) => sum + p.bit, 0)).toBe(inviteBits);
    expect(DISCORD_BOT_PERMISSIONS).toBe(String(inviteBits)); // the link the setup script prints
  });

  it('every permission is one exact bit', () => {
    for (const { bit } of REQUIRED_BOT_PERMISSIONS) {
      expect(Number.isSafeInteger(bit)).toBe(true);
      expect(Number.isInteger(Math.log2(bit))).toBe(true);
    }
  });
});
