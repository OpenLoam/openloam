# Utiliser votre propre domaine

Votre site peut fonctionner à votre propre adresse, par exemple www.votrenom.com.

1. **Achetez un domaine, ou utilisez celui que vous avez**, chez un bureau d’enregistrement.
2. **Ajoutez le domaine chez votre hébergeur.** L’hébergeur du site vous indique quels enregistrements DNS créer (en général un CNAME pour www et un enregistrement A pour le domaine seul). Créez-les auprès de votre bureau d’enregistrement. Il peut s’écouler de quelques minutes à une journée avant que le domaine fonctionne.
3. **Attendez le certificat de sécurité (https).** Il est normalement délivré automatiquement une fois les enregistrements DNS corrects. Le site doit utiliser https.
4. **Indiquez la nouvelle adresse à la plateforme.** Ouvrez **Paramètres** dans l’admin et renseignez **URL du site**. Les e-mails l’utilisent pour leurs liens : une valeur fausse ou manquante donne donc de mauvais liens dans les e-mails. Le plan du site (sitemap), qui aide les moteurs de recherche à trouver vos pages, l’utilise aussi. Vous pouvez l’envoyer dans Google Search Console : votre adresse suivie de `/sitemap.xml`.
5. **Mettez à jour les autres services qui connaissent votre adresse** : l’adresse du site et les adresses de redirection autorisées du service de connexion (sinon les liens de réinitialisation du mot de passe ne fonctionnent plus), l’adresse du webhook Stripe si elle contient l’ancienne adresse, et la liste de domaines de votre service vidéo pour que les vidéos continuent de fonctionner.
6. **Adresse d’expédition des e-mails.** Si vous envoyez depuis votre propre domaine, le service d’e-mail doit d’abord le vérifier à l’aide de quelques enregistrements DNS pour que les e-mails arrivent de façon fiable.

Les étapes 2, 5 et 6 se font en dehors de l’admin. Si vous n’y avez pas accès, demandez à la personne qui héberge votre plateforme. Vérifiez le résultat en ouvrant la nouvelle adresse, en vous connectant et en vous envoyant un e-mail de réinitialisation du mot de passe.
