# Connecter Discord avec votre propre bot

Une fois Discord connecté, la plateforme peut créer une structure de salons pour chaque cours, donner les bons rôles aux participants, publier vos articles de blog et envoyer des rappels. Votre site le fait à l’aide d’un **bot**, et chaque site a besoin du sien. Ne partagez jamais un bot entre plusieurs sites : la personne qui a son jeton contrôle le bot sur tous les serveurs qu’il a rejoints.

Vous devez être administrateur de votre serveur Discord. Les étapes 3, 4 et 8 se font là où votre site est hébergé. Si quelqu’un d’autre l’héberge, envoyez-lui cette page.

## 1. Créer le bot

1. Ouvrez le [Discord Developer Portal](https://discord.com/developers/applications) et choisissez **New Application**. Donnez-lui un nom que vos participants reconnaîtront, par exemple celui de votre site.
2. Ouvrez **Bot** dans le menu. Choisissez le nom et l’image du bot. C’est ce que les participants voient dans Discord.
3. De préférence, désactivez **Public Bot** pour que personne d’autre ne puisse inviter le bot. Si Discord refuse, ouvrez d’abord **Installation** et réglez le lien d’installation sur **None**.

## 2. Copier trois valeurs

- **Jeton du bot :** sous **Bot**, choisissez **Reset Token** et copiez-le. Il n’est affiché qu’une seule fois.
- **Client ID** et **Client Secret :** sous **OAuth2**.

Le jeton et le client secret sont des mots de passe. Ne les collez jamais dans une discussion, un e-mail ou un document. Utilisez un gestionnaire de mots de passe si vous devez les transmettre à quelqu’un.

## 3. Enregistrer les valeurs sur le serveur

| Où | Nom | Valeur |
|---|---|---|
| Supabase → Edge Functions → Secrets | `DISCORD_BOT_TOKEN` | le jeton du bot |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_ID` | le Client ID |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_SECRET` | le Client Secret |
| Vercel → Settings → Environment Variables | `DISCORD_BOT_TOKEN` | encore le jeton du bot |
| Vercel → Settings → Environment Variables | `DISCORD_GUILD_ID` | l’ID du serveur de l’étape 7 |

Vercel n’utilise les nouvelles valeurs qu’après un nouveau déploiement.

## 4. Permettre aux participants d’associer leur compte

Sous **OAuth2** → **Redirects**, ajoutez cette adresse et enregistrez :

`https://<project-ref>.supabase.co/functions/v1/discord-link`

Remplacez `<project-ref>` par l’ID de votre projet Supabase. C’est la première partie de l’adresse du projet. L’adresse doit correspondre exactement.

## 5. Inviter le bot sur votre serveur

Remplacez `<client-id>` dans ce lien par votre Client ID et ouvrez-le dans votre navigateur :

`https://discord.com/oauth2/authorize?client_id=<client-id>&scope=bot&permissions=326685953040`

Choisissez votre serveur et approuvez. Le lien demande exactement ces permissions : Voir les salons, Gérer les salons, Gérer les rôles, Envoyer des messages, Créer des fils publics, Envoyer des messages dans les fils et Gérer les fils (nécessaire pour étiqueter les fils des leçons). Le bot n’a pas besoin d’être administrateur.

Si vous voulez que les événements de votre site apparaissent aussi comme événements dans Discord, donnez également au rôle du bot **Créer des événements** et **Se connecter** dans les paramètres du serveur.

## 6. Placer le rôle du bot au bon endroit

Ouvrez **Paramètres du serveur** → **Rôles** dans Discord. Le bot ne peut attribuer que les rôles situés **en dessous** du sien.

- Faites glisser le rôle du bot au-dessus des rôles des cours et du rôle de membre.
- Laissez-le en dessous de vos rôles d’administrateur et de modérateur.

## 7. Ajouter l’ID du serveur

1. Dans Discord, ouvrez **Paramètres utilisateur** → **Avancés** et activez **Mode développeur**.
2. Faites un clic droit sur l’icône de votre serveur et choisissez **Copier l’identifiant du serveur**.
3. Dans l’admin, ouvrez **Connexions**, collez-le dans **ID du serveur Discord (Guild ID)** et enregistrez.

Choisissez ensuite **Vérifier Discord** sous le champ. Vous voyez alors si le jeton fonctionne, si le bot est sur le serveur, quelles permissions manquent, si son rôle est assez haut et si les participants peuvent associer leur compte. Rien n’est modifié dans Discord. La vérification utilise les valeurs de Supabase : contrôlez donc vous-même celles de Vercel.

Si `DISCORD_GUILD_ID` est aussi défini dans Supabase, il est utilisé à la place du champ. **Vérifier Discord** vous l’indique le cas échéant.

Vous pouvez maintenant activer le fil Discord pour les leçons de votre choix et choisir **Créer la structure Discord** dans le cours. **Synchroniser Discord** ajoute plus tard ce qui manque et ne supprime rien.

## 8. Activer les notifications de commentaires et vérifier

Cette partie est exécutée dans un terminal par la personne qui héberge le site. Elle permet à la plateforme de chercher de nouveaux messages Discord une fois par heure :

1. Exécutez `scripts/setup/cron-discord.sql` sur la base de données, après `cron.sql`.
2. Exécutez `node scripts/setup/verify-install.mjs --discord` pour vérifier l’installation.

Les commandes avec toutes leurs variables se trouvent sous « Cron jobs » et « Verifying an installation » dans le guide d’installation, `docs/self-hosting.md`, fourni avec le code.

## Paramètres facultatifs

| Où | Nom | Effet |
|---|---|---|
| Supabase | `DISCORD_INVITE_URL` | Ajoute une invitation à votre serveur dans les e-mails d’événement. |
| Supabase | `DISCORD_VOICE_URL` | Le lien utilisé pour les événements qui n’ont pas leur propre lien. |
| Supabase et Vercel | `DISCORD_MEMBER_ROLE_ID` | Le rôle que reçoivent les membres lorsqu’ils associent leur compte. S’il manque dans Supabase, **Vérifier Discord** ignore ce rôle. |
| Vercel | `DISCORD_FORUM_CHANNEL_ID` | Le salon forum pour les articles de blog et les newsletters. |
| Vercel | `DISCORD_VOICE_CHANNEL_ID` | Le salon vocal utilisé pour les événements Discord. |
| Vercel | `VITE_DISCORD_INVITE_URL`, `VITE_DISCORD_CHANNEL_URL` | Les liens vers votre serveur sur le site. |
| Vercel | `VITE_DISCORD_GUILD_ID` | Fait fonctionner « Ouvrir dans Discord » dans les leçons. |
| Vercel | `VITE_DISCORD_BOT_NAME` | Le nom du bot dans les textes du site. |

Les noms qui commencent par `VITE_` sont visibles par tous les visiteurs. N’y mettez jamais un jeton ou un secret.

## En cas de problème

Commencez par **Vérifier Discord** sous **Connexions** dans l’admin. Les erreurs les plus courantes y sont indiquées.

- **403 ou « Missing Permissions » :** il manque une permission au bot, ou son rôle est en dessous du rôle qu’il doit attribuer. Vérifiez les étapes 5 et 6.
- **401 :** le jeton est faux ou a été réinitialisé. Copiez-en un nouveau et enregistrez-le dans Supabase et dans Vercel.
- **400 lors de la création des salons forum :** Discord n’a pas accepté les tags ou les paramètres du salon. C’est une erreur de la plateforme, pas de votre configuration. Envoyez le message du journal Supabase à l’assistance.
- **« Invalid OAuth2 redirect_uri » lorsqu’un participant associe son compte :** l’adresse de l’étape 4 ne correspond pas exactement.
- **Rien ne se passe et le journal Supabase indique `EarlyDrop` :** si cela arrive juste après le démarrage de la fonction, elle a planté. Déployez à nouveau les fonctions ou contactez l’assistance.
- **Le jeton a fuité :** choisissez tout de suite **Reset Token**. L’ancien cesse de fonctionner, et vous enregistrez le nouveau comme à l’étape 3.
