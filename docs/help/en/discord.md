# Connect Discord with your own bot

With Discord connected, the platform can create a channel structure for each course, give participants the right roles, post your blog posts and send reminders. Your site does this through a **bot**, and every site needs its own. Never share a bot between sites: whoever has its token controls the bot on every server it has joined.

You need to be an administrator of your Discord server. Steps 3, 4 and 8 are done where your site is hosted. If someone else hosts it, send them this page.

## 1. Create the bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and choose **New Application**. Give it a name your participants will recognise, for example the name of your site.
2. Open **Bot** in the menu. Choose the bot's name and picture. This is what participants see in Discord.
3. Preferably turn off **Public Bot**, so that nobody else can invite the bot. If Discord refuses, open **Installation** and set the install link to **None** first.

## 2. Copy three values

- **Bot token:** under **Bot**, choose **Reset Token** and copy it. It is shown only once.
- **Client ID** and **Client Secret:** under **OAuth2**.

The token and the client secret are passwords. Never paste them into a chat, an email or a document. Use a password manager if you have to hand them to someone.

## 3. Save the values on the server

| Where | Name | Value |
|---|---|---|
| Supabase → Edge Functions → Secrets | `DISCORD_BOT_TOKEN` | the bot token |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_ID` | the client ID |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_SECRET` | the client secret |
| Vercel → Settings → Environment Variables | `DISCORD_BOT_TOKEN` | the bot token again |
| Vercel → Settings → Environment Variables | `DISCORD_GUILD_ID` | the server ID from step 7 |

Vercel uses new values only after a new deployment.

## 4. Let participants connect their account

Under **OAuth2** → **Redirects**, add this address and save:

`https://<project-ref>.supabase.co/functions/v1/discord-link`

Replace `<project-ref>` with your Supabase project's ID. It is the first part of the project's address. The address must match exactly.

## 5. Invite the bot to your server

Replace `<client-id>` in this link with your Client ID and open it in your browser:

`https://discord.com/oauth2/authorize?client_id=<client-id>&scope=bot&permissions=326685953040`

Choose your server and approve. The link asks for exactly these permissions: View Channels, Manage Channels, Manage Roles, Send Messages, Create Public Threads, Send Messages in Threads and Manage Threads (needed to tag the lesson threads). The bot does not need to be an administrator.

If you want events on your site to appear as events in Discord too, also give the bot's role **Create Events** and **Connect** in the server settings.

## 6. Put the bot's role in the right place

Open **Server Settings** → **Roles** in Discord. The bot can only hand out roles that are **below** its own.

- Drag the bot's role above the course roles and the member role.
- Keep it below your administrator and moderator roles.

## 7. Add the server ID

1. In Discord, open **User Settings** → **Advanced** and turn on **Developer Mode**.
2. Right-click your server's icon and choose **Copy Server ID**.
3. In the admin, open **Connections**, paste it into **Discord Server ID (Guild ID)** and save.

Then choose **Check Discord** below the field. It tells you whether the token works, whether the bot is in the server, which permissions are missing, whether its role is high enough and whether participants can connect their account. It changes nothing in Discord. It uses the values in Supabase, so check the ones in Vercel yourself.

If `DISCORD_GUILD_ID` is also set in Supabase, it is used instead of the field. **Check Discord** tells you when that is the case.

You can now turn on the Discord thread for the lessons you want and choose **Create Discord structure** on the course. **Sync Discord** adds what is missing later and deletes nothing.

## 8. Turn on comment notifications and check

This part is run from a terminal by whoever hosts the site. It lets the platform look for new Discord messages once an hour:

1. Run `scripts/setup/cron-discord.sql` against the database, after `cron.sql`.
2. Run `node scripts/setup/verify-install.mjs --discord` to check the installation.

The commands with all their variables are under "Cron jobs" and "Verifying an installation" in the installation guide, `docs/self-hosting.md`, which comes with the code.

## Optional settings

| Where | Name | What it does |
|---|---|---|
| Supabase | `DISCORD_INVITE_URL` | Adds an invitation to your server in event emails. |
| Supabase | `DISCORD_VOICE_URL` | The link used for events that have no link of their own. |
| Supabase and Vercel | `DISCORD_MEMBER_ROLE_ID` | The role members get when they connect their account. Without it in Supabase, **Check Discord** skips this role. |
| Vercel | `DISCORD_FORUM_CHANNEL_ID` | The forum channel for blog posts and newsletters. |
| Vercel | `DISCORD_VOICE_CHANNEL_ID` | The voice channel used for Discord events. |
| Vercel | `VITE_DISCORD_INVITE_URL`, `VITE_DISCORD_CHANNEL_URL` | Links to your server on the site. |
| Vercel | `VITE_DISCORD_GUILD_ID` | Makes "Open in Discord" work in lessons. |
| Vercel | `VITE_DISCORD_BOT_NAME` | The bot's name in texts on the site. |

Names that start with `VITE_` are visible to every visitor. Never put a token or a secret in them.

## If something goes wrong

Start with **Check Discord** under **Connections** in the admin. It names the most common faults.

- **403 or "Missing Permissions":** the bot lacks a permission, or its role is below the role it should hand out. Check steps 5 and 6.
- **401:** the token is wrong or has been reset. Copy a new one and save it in both Supabase and Vercel.
- **400 when forum channels are created:** Discord did not accept the channel's tags or settings. This is a fault in the platform, not in your setup. Send the message from the Supabase log to support.
- **"Invalid OAuth2 redirect_uri" when a participant connects:** the address in step 4 does not match exactly.
- **Nothing happens and the Supabase log says `EarlyDrop`:** if it comes right after the function starts, the function crashed. Deploy the functions again or contact support.
- **The token has leaked:** choose **Reset Token** right away. The old one stops working, and you save the new one as in step 3.
