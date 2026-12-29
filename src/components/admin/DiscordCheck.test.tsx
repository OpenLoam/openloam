import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { discordCheckRows, type DiscordCheckResult } from '@/lib/discordCheck';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/lib/helpLinks', () => ({ helpTopicUrl: (topic: string, lang: string) => `https://help.example/${lang}/${topic}` }));

import { DiscordCheck } from './DiscordCheck';

const green: DiscordCheckResult = {
  token_ok: true, bot_name: 'coursebot', server_id: 'ok', server_id_source: 'setting', in_guild: true, missing_permissions: [], role_below: [],
  unusable_roles: [], roles_checked: 2, member_role_configured: true, oauth_configured: true, incomplete: null,
};
const states = (r: Partial<DiscordCheckResult>) => discordCheckRows({ ...green, ...r }).map((row) => `${row.state} ${row.key}`);

async function check(reply: unknown) {
  invoke.mockResolvedValue(reply);
  render(<QueryClientProvider client={new QueryClient()}><DiscordCheck /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Check Discord' }));
}

describe('DiscordCheck', () => {
  beforeEach(async () => {
    invoke.mockReset();
    await i18n.changeLanguage('en');
  });

  it('asks nothing until the button is pressed, then shows every row as OK in text', async () => {
    await check({ data: green, error: null });
    const items = within(await screen.findByRole('list')).getAllByRole('listitem');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('discord-check', { body: {} });
    expect(items).toHaveLength(5);
    for (const item of items) expect(item).toHaveTextContent('OK:');
    expect(items[0]).toHaveTextContent('coursebot');
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://help.example/en/discord');
  });

  it('names what is wrong', async () => {
    await check({ data: { ...green, missing_permissions: ['Manage Roles'], role_below: ['yoga_modul_1'] }, error: null });
    expect(await screen.findByText(/lacks these permissions: Manage Roles\./)).toBeInTheDocument();
    expect(screen.getByText(/not above them: yoga_modul_1\./)).toBeInTheDocument();
    expect(screen.getAllByText('Needs fixing:')).toHaveLength(2);
  });

  it('says that the token is missing on 503 integration_not_configured', async () => {
    const context = new Response(JSON.stringify({ error: 'integration_not_configured', integration: 'discord' }), { status: 503 });
    await check({ data: null, error: { context } });
    expect(await screen.findByText(/The bot token is missing/)).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('other errors and odd answers give a general message', async () => {
    await check({ data: 'ok', error: null });
    expect(await screen.findByText(/could not be run/)).toBeInTheDocument();
  });

  it('is in Swedish too', async () => {
    await i18n.changeLanguage('sv');
    render(<QueryClientProvider client={new QueryClient()}><DiscordCheck /></QueryClientProvider>);
    expect(screen.getByRole('button', { name: 'Kontrollera Discord' })).toBeInTheDocument();
  });

  it('shows neither OK nor an error for what could not be checked', async () => {
    const open = { token_ok: null, server_id: null, in_guild: null, missing_permissions: null, role_below: null, unusable_roles: null, roles_checked: null } as const;
    expect(states(open)).toEqual(['unknown token.unknown', 'unknown server.unknown', 'unknown permissions.unknown', 'unknown roles.unknown', 'ok oauth.ok']);
    await check({ data: { ...green, ...open, incomplete: 'rate_limited' }, error: null });
    expect(await screen.findByText(/Discord asked us to wait/)).toBeInTheDocument();
    expect(screen.getAllByText('Not checked:')).toHaveLength(4);
  });

  it('points to the secret when DISCORD_GUILD_ID is used instead of the field', async () => {
    expect(states({})).not.toContain('info server.fromSecret');
    await check({ data: { ...green, server_id: 'invalid', server_id_source: 'secret', in_guild: null }, error: null });
    expect(await screen.findByText(/DISCORD_GUILD_ID in Supabase is used instead of the field above/)).toBeInTheDocument();
    expect(screen.getByText(/The server ID is not valid/)).toBeInTheDocument();
    expect(states({ in_guild: false, server_id_source: 'secret' })).toEqual(expect.arrayContaining(['fail server.notInGuild', 'info server.fromSecret']));
  });

  it('rows: server ID, deleted roles, nothing to hand out, no member role, OAuth', () => {
    expect(states({ server_id: 'missing', in_guild: null })).toContain('fail server.missing');
    expect(states({ server_id: 'invalid', in_guild: null })).toContain('fail server.invalid');
    expect(states({ in_guild: false })).toContain('fail server.notInGuild');
    const gone = states({ unusable_roles: ['x'] });
    expect(gone).toContain('fail roles.unusable');
    expect(gone).not.toContain('ok roles.ok');
    const none = states({ roles_checked: 0, member_role_configured: false });
    expect(none).toEqual(expect.arrayContaining(['info roles.none', 'info roles.noMemberRole']));
    expect(none).not.toContain('ok roles.ok');
    expect(states({ oauth_configured: false })).toContain('fail oauth.fail');
  });
});
