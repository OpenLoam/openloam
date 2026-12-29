# Discord mit deinem eigenen Bot verbinden

Wenn Discord verbunden ist, kann die Plattform für jeden Kurs eine Kanalstruktur erstellen, Teilnehmenden die richtigen Rollen geben, deine Blogbeiträge posten und Erinnerungen senden. Deine Website macht das über einen **Bot**, und jede Website braucht ihren eigenen. Teile einen Bot nie zwischen Websites: Wer seinen Token hat, kontrolliert den Bot auf jedem Server, dem er beigetreten ist.

Du brauchst Administratorrechte auf deinem Discord-Server. Die Schritte 3, 4 und 8 werden dort erledigt, wo deine Website gehostet wird. Wenn das jemand anderes macht, schick dieser Person diese Seite.

## 1. Den Bot erstellen

1. Öffne das [Discord Developer Portal](https://discord.com/developers/applications) und wähle **New Application**. Gib der Anwendung einen Namen, den deine Teilnehmenden erkennen, zum Beispiel den Namen deiner Website.
2. Öffne im Menü **Bot**. Wähle Name und Bild des Bots. Das sehen Teilnehmende in Discord.
3. Schalte am besten **Public Bot** aus, damit niemand sonst den Bot einladen kann. Wenn Discord das ablehnt, öffne zuerst **Installation** und setze den Installationslink auf **None**.

## 2. Drei Werte kopieren

- **Bot-Token:** Wähle unter **Bot** die Option **Reset Token** und kopiere ihn. Er wird nur einmal angezeigt.
- **Client ID** und **Client Secret:** unter **OAuth2**.

Der Token und das Client Secret sind Passwörter. Füge sie nie in einen Chat, eine E-Mail oder ein Dokument ein. Nutze einen Passwortmanager, wenn du sie an jemanden weitergeben musst.

## 3. Die Werte auf dem Server speichern

| Wo | Name | Wert |
|---|---|---|
| Supabase → Edge Functions → Secrets | `DISCORD_BOT_TOKEN` | der Bot-Token |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_ID` | die Client ID |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_SECRET` | das Client Secret |
| Vercel → Settings → Environment Variables | `DISCORD_BOT_TOKEN` | noch einmal der Bot-Token |
| Vercel → Settings → Environment Variables | `DISCORD_GUILD_ID` | die Server-ID aus Schritt 7 |

Vercel verwendet neue Werte erst nach einem neuen Deployment.

## 4. Teilnehmende ihr Konto verbinden lassen

Füge unter **OAuth2** → **Redirects** diese Adresse hinzu und speichere:

`https://<project-ref>.supabase.co/functions/v1/discord-link`

Ersetze `<project-ref>` durch die ID deines Supabase-Projekts. Sie ist der erste Teil der Adresse des Projekts. Die Adresse muss genau übereinstimmen.

## 5. Den Bot auf deinen Server einladen

Ersetze `<client-id>` in diesem Link durch deine Client ID und öffne ihn im Browser:

`https://discord.com/oauth2/authorize?client_id=<client-id>&scope=bot&permissions=326685953040`

Wähle deinen Server und bestätige. Der Link fordert genau diese Berechtigungen an: Kanäle ansehen (View Channels), Kanäle verwalten (Manage Channels), Rollen verwalten (Manage Roles), Nachrichten senden (Send Messages), Öffentliche Threads erstellen (Create Public Threads), Nachrichten in Threads senden (Send Messages in Threads) und Threads verwalten (Manage Threads; nötig, um die Lektions-Threads mit Tags zu versehen). Der Bot muss kein Administrator sein.

Wenn Events auf deiner Website auch als Events in Discord erscheinen sollen, gib der Rolle des Bots in den Servereinstellungen außerdem **Events erstellen** (Create Events) und **Verbinden** (Connect).

## 6. Die Rolle des Bots an die richtige Stelle setzen

Öffne in Discord **Servereinstellungen** → **Rollen**. Der Bot kann nur Rollen vergeben, die **unter** seiner eigenen stehen.

- Ziehe die Rolle des Bots über die Kursrollen und die Mitgliederrolle.
- Lass sie unter deinen Administrator- und Moderatorrollen.

## 7. Die Server-ID eintragen

1. Öffne in Discord **Benutzereinstellungen** → **Erweitert** und schalte den **Entwicklermodus** ein.
2. Klicke mit der rechten Maustaste auf das Symbol deines Servers und wähle **Server-ID kopieren**.
3. Öffne im Adminbereich **Verbindungen**, füge sie bei **Discord-Server-ID (Guild-ID)** ein und speichere.

Wähle dann **Discord prüfen** unter dem Feld. Du erfährst, ob der Token funktioniert, ob der Bot auf dem Server ist, welche Berechtigungen fehlen, ob seine Rolle weit genug oben steht und ob Teilnehmende ihr Konto verbinden können. In Discord wird dabei nichts geändert. Geprüft werden die Werte in Supabase; die in Vercel musst du selbst prüfen.

Wenn `DISCORD_GUILD_ID` auch in Supabase gesetzt ist, wird dieser Wert statt des Felds verwendet. **Discord prüfen** weist dich darauf hin.

Jetzt kannst du bei den gewünschten Lektionen den Discord-Thread einschalten und beim Kurs **Discord-Struktur erstellen** wählen. **Discord synchronisieren** ergänzt später, was fehlt, und löscht nichts.

## 8. Kommentarbenachrichtigungen einschalten und prüfen

Diesen Teil führt die Person, die die Website hostet, in einem Terminal aus. Danach sucht die Plattform einmal pro Stunde nach neuen Discord-Nachrichten:

1. Führe `scripts/setup/cron-discord.sql` in der Datenbank aus, nach `cron.sql`.
2. Führe `node scripts/setup/verify-install.mjs --discord` aus, um die Installation zu prüfen.

Die Befehle mit allen Variablen stehen unter „Cron jobs“ und „Verifying an installation“ in der Installationsanleitung `docs/self-hosting.md`, die dem Code beiliegt.

## Optionale Einstellungen

| Wo | Name | Wirkung |
|---|---|---|
| Supabase | `DISCORD_INVITE_URL` | Fügt E-Mails zu Events eine Einladung auf deinen Server hinzu. |
| Supabase | `DISCORD_VOICE_URL` | Der Link für Events, die keinen eigenen Link haben. |
| Supabase und Vercel | `DISCORD_MEMBER_ROLE_ID` | Die Rolle, die Mitglieder beim Verbinden ihres Kontos bekommen. Fehlt sie in Supabase, überspringt **Discord prüfen** diese Rolle. |
| Vercel | `DISCORD_FORUM_CHANNEL_ID` | Der Forumskanal für Blogbeiträge und Newsletter. |
| Vercel | `DISCORD_VOICE_CHANNEL_ID` | Der Sprachkanal für Discord-Events. |
| Vercel | `VITE_DISCORD_INVITE_URL`, `VITE_DISCORD_CHANNEL_URL` | Links zu deinem Server auf der Website. |
| Vercel | `VITE_DISCORD_GUILD_ID` | Damit funktioniert „In Discord öffnen“ in Lektionen. |
| Vercel | `VITE_DISCORD_BOT_NAME` | Der Name des Bots in Texten auf der Website. |

Namen, die mit `VITE_` beginnen, sind für alle Besucher sichtbar. Schreib nie einen Token oder ein Secret hinein.

## Wenn etwas nicht funktioniert

Beginne mit **Discord prüfen** unter **Verbindungen** im Adminbereich. Dort werden die häufigsten Fehler genannt.

- **403 oder „Missing Permissions“:** Dem Bot fehlt eine Berechtigung, oder seine Rolle steht unter der Rolle, die er vergeben soll. Prüfe die Schritte 5 und 6.
- **401:** Der Token ist falsch oder wurde zurückgesetzt. Kopiere einen neuen und speichere ihn in Supabase und in Vercel.
- **400 beim Erstellen von Forumskanälen:** Discord hat die Tags oder Einstellungen des Kanals nicht akzeptiert. Das ist ein Fehler der Plattform, nicht deiner Einrichtung. Schick die Meldung aus dem Supabase-Protokoll an den Support.
- **„Invalid OAuth2 redirect_uri“, wenn jemand sein Konto verbindet:** Die Adresse aus Schritt 4 stimmt nicht genau überein.
- **Es passiert nichts und im Supabase-Protokoll steht `EarlyDrop`:** Wenn das direkt nach dem Start der Funktion kommt, ist sie abgestürzt. Veröffentliche die Funktionen neu oder kontaktiere den Support.
- **Der Token ist in falsche Hände geraten:** Wähle sofort **Reset Token**. Der alte funktioniert dann nicht mehr, und du speicherst den neuen wie in Schritt 3.
