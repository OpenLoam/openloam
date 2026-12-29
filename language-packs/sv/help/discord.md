# Koppla Discord med en egen bot

När Discord är kopplat kan plattformen skapa kanaler för varje kurs, ge deltagarna rätt roller, publicera dina blogginlägg och skicka påminnelser. Det sker genom en **bot**, och varje sajt behöver en egen. Dela aldrig en bot mellan sajter: den som har botens token styr boten på alla servrar den är med i.

Du behöver vara administratör på din Discord-server. Steg 3, 4 och 8 görs där sajten driftas. Sköter någon annan driften kan du skicka den här sidan till dem.

## 1. Skapa boten

1. Öppna [Discord Developer Portal](https://discord.com/developers/applications) och välj **New Application**. Ge den ett namn som deltagarna känner igen, till exempel sajtens namn.
2. Öppna **Bot** i menyn. Välj botens namn och bild. Det är så deltagarna ser den i Discord.
3. Stäng gärna av **Public Bot**, så att ingen annan kan bjuda in boten. Säger Discord nej öppnar du först **Installation** och sätter installationslänken till **None**.

## 2. Kopiera tre värden

- **Bot Token:** under **Bot**, välj **Reset Token** och kopiera. Den visas bara en gång.
- **Client ID** och **Client Secret:** under **OAuth2**.

Token och Client Secret är lösenord. Klistra aldrig in dem i en chatt, ett mejl eller ett dokument. Använd en lösenordshanterare om du måste lämna över dem till någon.

## 3. Spara värdena på servern

| Var | Namn | Värde |
|---|---|---|
| Supabase → Edge Functions → Secrets | `DISCORD_BOT_TOKEN` | botens token |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_ID` | Client ID |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_SECRET` | Client Secret |
| Vercel → Settings → Environment Variables | `DISCORD_BOT_TOKEN` | botens token igen |
| Vercel → Settings → Environment Variables | `DISCORD_GUILD_ID` | server-ID:t från steg 7 |

Vercel använder nya värden först efter en ny publicering av sajten.

## 4. Låt deltagarna koppla sitt konto

Under **OAuth2** → **Redirects** lägger du till den här adressen och sparar:

`https://<projekt-ref>.supabase.co/functions/v1/discord-link`

Byt ut `<projekt-ref>` mot ditt Supabase-projekts ID. Det är första delen av projektets adress. Adressen måste stämma exakt.

## 5. Bjud in boten till din server

Byt ut `<client-id>` i länken mot ditt Client ID och öppna den i webbläsaren:

`https://discord.com/oauth2/authorize?client_id=<client-id>&scope=bot&permissions=326685953040`

Välj din server och godkänn. Länken ber om exakt de här behörigheterna: View Channels, Manage Channels, Manage Roles, Send Messages, Create Public Threads, Send Messages in Threads och Manage Threads (behövs för att märka lektionstrådarna). Boten behöver inte vara administratör.

Vill du att sajtens träffar också ska synas som evenemang i Discord ger du dessutom botens roll **Create Events** och **Connect** i serverinställningarna.

## 6. Lägg botens roll på rätt plats

Öppna **Serverinställningar** → **Roller** i Discord. Boten kan bara dela ut roller som ligger **under** dess egen.

- Dra botens roll ovanför kursrollerna och medlemsrollen.
- Låt den ligga under dina administratörs- och moderatorsroller.

## 7. Fyll i server-ID

1. Öppna **Användarinställningar** → **Avancerat** i Discord och slå på **Utvecklarläge**.
2. Högerklicka på serverns ikon och välj **Kopiera server-ID**.
3. Öppna **Kopplingar** i admin, klistra in det i **Discord Server-ID (Guild ID)** och spara.

Välj sedan **Kontrollera Discord** under fältet. Du får veta om token fungerar, om boten är med på servern, vilka behörigheter som saknas, om dess roll ligger tillräckligt högt och om deltagarna kan koppla sitt konto. Inget ändras i Discord. Kontrollen använder värdena i Supabase, så de i Vercel får du kontrollera själv.

Är `DISCORD_GUILD_ID` också satt i Supabase används det värdet i stället för fältet. **Kontrollera Discord** säger till när det är så.

Nu kan du slå på Discord-tråd för de lektioner du vill och välja **Skapa Discord-struktur** på kursen. **Synka Discord** lägger senare till det som saknas och raderar ingenting.

## 8. Slå på kommentarsbevakningen och kontrollera

Den här delen körs i en terminal av den som driftar sajten. Plattformen letar då efter nya Discord-meddelanden en gång i timmen:

1. Kör `scripts/setup/cron-discord.sql` mot databasen, efter `cron.sql`.
2. Kör `node scripts/setup/verify-install.mjs --discord` för att kontrollera installationen.

Kommandona med alla variabler finns under "Cron jobs" och "Verifying an installation" i installationsguiden, `docs/self-hosting.md`, som följer med koden (på engelska).

## Valfria inställningar

| Var | Namn | Vad den gör |
|---|---|---|
| Supabase | `DISCORD_INVITE_URL` | Lägger en inbjudan till servern i mejl om träffar. |
| Supabase | `DISCORD_VOICE_URL` | Länken som används för träffar utan egen länk. |
| Supabase och Vercel | `DISCORD_MEMBER_ROLE_ID` | Rollen som medlemmar får när de kopplar sitt konto. Saknas den i Supabase hoppar **Kontrollera Discord** över rollen. |
| Vercel | `DISCORD_FORUM_CHANNEL_ID` | Forumkanalen för blogginlägg och nyhetsbrev. |
| Vercel | `DISCORD_VOICE_CHANNEL_ID` | Röstkanalen som används för evenemang i Discord. |
| Vercel | `VITE_DISCORD_INVITE_URL`, `VITE_DISCORD_CHANNEL_URL` | Länkar till servern på sajten. |
| Vercel | `VITE_DISCORD_GUILD_ID` | Gör att "Öppna i Discord" fungerar i lektionerna. |
| Vercel | `VITE_DISCORD_BOT_NAME` | Botens namn i texter på sajten. |

Namn som börjar med `VITE_` är synliga för alla besökare. Lägg aldrig en token eller hemlighet där.

## Om något går fel

Börja med **Kontrollera Discord** under **Kopplingar** i admin. Den säger vad som är fel i de vanligaste fallen.

- **403 eller "Missing Permissions":** boten saknar en behörighet, eller så ligger dess roll under rollen den ska dela ut. Kontrollera steg 5 och 6.
- **401:** token är fel eller har bytts. Kopiera en ny och spara den i både Supabase och Vercel.
- **400 när forumkanaler skapas:** Discord godtog inte kanalens taggar eller inställningar. Det är ett fel i plattformen, inte i din uppsättning. Skicka meddelandet från Supabase-loggen till supporten.
- **"Invalid OAuth2 redirect_uri" när en deltagare kopplar sitt konto:** adressen i steg 4 stämmer inte exakt.
- **Inget händer och Supabase-loggen visar `EarlyDrop`:** kommer det direkt när funktionen startar har den kraschat. Publicera funktionerna igen eller kontakta supporten.
- **Token har läckt:** välj **Reset Token** direkt. Den gamla slutar fungera, och du sparar den nya som i steg 3.
