# Créer un cours et des leçons

Allez dans **Cours** dans l’admin et choisissez d’ajouter un nouveau cours.

1. Remplissez le titre, une courte description et une image. Un nouveau cours n’est pas publié tant que vous n’avez pas activé Publié.
2. Fixez le prix, ou indiquez que le cours est gratuit. Pour les cours payants, les paiements doivent d’abord être configurés (voir « Connecter Stripe »).
3. Ajoutez un **module**. Un module est un chapitre qui regroupe des leçons.
4. Ajoutez des **leçons** dans le module. Une leçon peut contenir du texte, des images, un lien vidéo et des pièces jointes. Collez le lien vidéo ou le code d’intégration de votre service vidéo.
5. Créez une **session** (une édition du cours). Sans session, personne ne peut s’inscrire au cours. Si vous voulez seulement un cours que chacun suit à son rythme, utilisez le bouton qui crée en un clic une session en autonomie. Voir « Sessions et ouverture progressive ».
6. Lorsque tout est en ordre, publiez le cours.

Conseils :

- Cochez **Aperçu** sur une leçon pour que tout le monde, même les personnes non connectées, puisse l’ouvrir depuis la page du cours. C’est un bon moyen de montrer à quoi ressemble le cours.
- Utilisez **Dupliquer** sur un cours, un module ou une leçon pour le copier comme point de départ. Un cours copié n’est pas publié. Un module ou une leçon copiés se placent juste après l’original et sont visibles immédiatement si le cours est publié. Les horaires des webinaires, les liens en direct et les canaux Discord ne sont pas copiés, et l’e-mail de rappel d’un module copié est désactivé au départ. La copie utilise les mêmes fichiers d’images et de pièces jointes que l’original : ne supprimez donc pas ces fichiers de la médiathèque tant que l’un des deux en a besoin.
- Les vidéos payantes devraient venir d’un service qui peut limiter la lecture à votre propre domaine. YouTube ne convient qu’au contenu ouvert à tous.
- **Les pièces jointes ne sont pas protégées.** Seules les personnes qui peuvent ouvrir la leçon les y voient, mais toute personne qui reçoit le lien d’un fichier peut l’ouvrir sans se connecter, par exemple si un participant le partage. Ne joignez pas de fichiers qui doivent rester réservés aux acheteurs.

Voir aussi : « Sessions et ouverture progressive », « Retirer des participants », « Exporter et importer un cours ».

## Supprimer un cours

Un cours qui a des achats ou des factures ne peut pas être supprimé, car ce sont des pièces comptables qui doivent être conservées. C’est aussi le cas lorsque l’achat est remboursé, que la facture est annulée ou que le compte de l’acheteur est supprimé. Il en va de même pour les services, et pour les événements avec des inscriptions payantes. Si quelqu’un a commencé un paiement qui n’est pas terminé, réessayez le lendemain.

Faites plutôt ceci :

- **Dépubliez-le :** modifiez le cours et désactivez **Publié**. Il est alors fermé à tous sauf aux administrateurs et aux formateurs du cours, y compris aux personnes qui l’ont acheté.
- **Arrêtez de le vendre, mais laissez l’accès aux participants :** laissez-le publié, fermez les inscriptions de ses sessions et désactivez **Afficher dans le catalogue**.

Un cours sans achats peut être supprimé, même s’il a des participants inscrits gratuitement. Leurs inscriptions et leur progression sont alors également supprimées. Un événement qui n’a que des inscriptions gratuites peut aussi être supprimé, et les inscriptions disparaissent avec lui. Un événement avec des inscriptions payantes peut être dépublié : il n’est alors plus affiché, même pas aux personnes inscrites, et aucun rappel n’est envoyé. Effectuez vous-même les remboursements éventuels sous **Paiements**.

Une inscription liée à un achat ne peut pas non plus être retirée, même si l’événement est devenu gratuit : elle indique à quoi correspond le paiement. Si quelqu’un ne vient pas, effectuez un remboursement sous **Paiements**. L’inscription est alors marquée comme remboursée et la place se libère. Si quelqu’un a commencé pour l’inscription un paiement qui n’est pas terminé, réessayez le lendemain.

## Attestation à la fin du cours

Dans les paramètres du cours, vous choisissez **Attestation de cours** :

- **Lorsque toutes les leçons sont terminées** : les participants la reçoivent automatiquement. Les leçons de coaching ne comptent que pour les personnes qui ont acheté le coaching.
- **Lorsque vous indiquez que le participant a terminé** : ouvrez **Utilisateurs**, choisissez le cours et cliquez sur l’icône d’attestation sur la ligne du participant.

Les participants la téléchargent en PDF depuis la page du cours. Elle a aussi une adresse où tout le monde peut vérifier qu’elle est valide. Cette page n’affiche que le nom, le cours et la date.

Si les badges numériques sont activés pour votre site, les participants peuvent aussi télécharger l’attestation sous forme de **badge numérique** (Open Badges 3.0) et l’ajouter à leur profil LinkedIn. D’autres services peuvent vérifier qu’un badge vient bien de vous. Un badge déjà téléchargé ne peut pas être repris si l’attestation est retirée, mais la page de l’attestation montre toujours ce qui est valable aujourd’hui. Les badges sont activés par la personne qui gère le site, pas dans l’admin.

Vous modifiez le texte sous **Attestations de cours**, en dessous de la liste des cours. Seuls les administrateurs voient cette section. L’apparence suit votre design. Si le cours est remboursé, l’attestation n’est plus valide. Si vous retirez seulement un participant, elle reste valide. La copie d’un cours commence sans attestations.
