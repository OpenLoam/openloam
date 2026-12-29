# Transférer votre blog ici ou ailleurs

Vous pouvez emporter tous vos articles de blog vers une autre plateforme, et importer des articles depuis WordPress.

## Étiquettes et langues

Si votre site a plusieurs langues, une étiquette peut appartenir à l’une de ces langues ou à toutes les langues. Vous le choisissez sous **Blog → Étiquettes**, lorsque vous ajoutez une étiquette ou avec le crayon à côté.

- Lorsque vous écrivez un article, les étiquettes de sa langue et celles de toutes les langues vous sont proposées.
- Les visiteurs ne voient une étiquette dans le filtre du blog que si elle appartient à leur langue, ou à toutes, et si au moins un article dans cette langue la porte.
- Si vous changez la langue d’un article ou d’une étiquette, les étiquettes déjà choisies restent sur l’article. Elles sont marquées de leur langue dans le formulaire de l’article.
- Deux étiquettes ne peuvent pas avoir le même nom, même dans des langues différentes. Utilisez une seule étiquette et réglez-la sur **Toutes les langues**.
- Renommer une étiquette ne change pas son adresse : les liens vers elle continuent de fonctionner.

## Exporter

Sous **Blog**, choisissez **Exporter le blog** et un format :

- **WordPress (WXR)** : le format standard des blogs. Lu par WordPress (Outils → Importer) et par d’autres plateformes qui importent depuis WordPress. Les images restent des liens vers ce site : laissez donc le site en ligne jusqu’à ce que la nouvelle plateforme les ait récupérées.
- **Markdown (zip)** : un fichier texte par article avec le titre, la date, les étiquettes et la langue en tête, plus toutes les images. Fonctionne avec des générateurs de sites comme Hugo, Jekyll et Astro.

Tous les articles sont inclus : publiés, brouillons et programmés. Les commentaires d’un ancien blog sont inclus dans le fichier WordPress, mais pas dans le zip Markdown. Les commentaires que vous avez désactivés sont aussi dans le fichier : ils restent masqués si vous l’importez dans un autre site de ce type, mais WordPress les affiche. Non inclus : les fils Discord, le réglage « Afficher sur la page d’accueil », le point focal de l’image de couverture et la dépublication programmée.

## Importer depuis WordPress

1. Exportez dans WordPress : **Outils → Exporter → Articles** (ou Tout le contenu). Vous obtenez un fichier .xml.
2. Pour reprendre les images : compressez le dossier `wp-content/uploads` en zip. WordPress.com propose **Exporter la médiathèque**.
3. Sous **Blog**, choisissez **Importer depuis WordPress**, sélectionnez le fichier .xml et, si vous l’avez, le zip des images.
4. Choisissez la langue des articles et vérifiez l’aperçu. Il indique combien d’articles seront importés, lesquels existent déjà et ce qui est omis.

Comment fonctionne l’importation :

- Les articles deviennent des **brouillons**, sauf si vous cochez **Conserver le statut de publication**. Un brouillon garde sa date d’origine lorsque vous le publiez.
- Les articles protégés par un **mot de passe** dans WordPress deviennent toujours des brouillons, car les articles ne peuvent pas en avoir ici. L’aperçu les nomme.
- Les articles existants ne sont jamais écrasés. Si une adresse est déjà prise, le nouvel article reçoit un numéro à la fin. Un article ayant le même titre et la même adresse qu’un article existant est ignoré : vous pouvez donc relancer l’importation.
- Seuls les articles de blog sont importés, pas les pages comme « À propos ». Les catégories et les étiquettes deviennent des étiquettes. Les nouvelles étiquettes appartiennent à la langue choisie pour l’importation ; une étiquette que vous avez déjà garde sa langue. Si elle appartient à une autre langue, un message vous donne son nom, et vous pouvez la régler sur **Toutes les langues**.
- Les images ne sont jamais récupérées depuis l’ancien site. Celles qui manquent dans le zip sont retirées des articles.
- Les noms des auteurs sont repris et affichés sur les articles (aucun compte n’est créé). Les visiteurs qui utilisent une ancienne adresse sont redirigés vers l’article ici.
- Les commentaires approuvés sont repris, mais pas ceux des articles déjà présents ici.

## Commentaires de l’ancien blog

Les commentaires importés sont affichés sous l’article, en lecture seule. Les noms, les adresses e-mail et les autres données des personnes qui les ont écrits ne sont jamais lus : chaque commentaire est affiché comme « Lecteur » ou « L’auteur », avec sa date. Un nom peut toutefois être mentionné dans le texte lui-même.

- **Rechercher et supprimer :** sous **Blog**, choisissez **Anciens commentaires**. Utilisez cette fonction si quelqu’un vous demande de retirer ce qu’il a écrit.
- **Désactiver pour tout le blog :** la case en haut de **Anciens commentaires**.
- **Désactiver pour un article :** ouvrez l’article et utilisez **Afficher les commentaires de l’ancien blog**.

Les commentaires désactivés ne sont visibles que par vous, en tant qu’administrateur.
