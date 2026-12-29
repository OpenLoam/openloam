# Connecter un assistant IA

Vous pouvez laisser votre propre assistant IA, comme Claude, lire le contenu de votre site, suggérer un design, déposer des brouillons d’articles de blog et de pages, et proposer des modifications de ceux que vous avez déjà. Vous utilisez votre propre compte auprès du service d’IA. Rien n’est connecté tant que vous n’avez pas créé de clé.

## Créer une clé

1. Ouvrez **Connexions** → **Assistants IA** → **Créer une clé**.
2. Donnez un nom à la clé, pour vous rappeler qui ou quoi l’utilise.
3. Choisissez ce que l’assistant peut faire dans chaque domaine : cours, blog, pages et design. Chaque domaine commence sur **Aucun accès**.
4. Choisissez la durée de validité de la clé, un an au maximum.
5. Créez la clé, puis copiez tout de suite le nom, l’adresse et la clé dans les paramètres de connecteur de l’assistant. La clé n’est affichée qu’une seule fois.

Le nom proposé est l’adresse de votre site suivie de MCP, par exemple `example.com MCP`, pour que vous reconnaissiez la connexion parmi les autres. `Authorization` est le nom de l’en-tête qui porte la clé, pas celui de la connexion. Une connexion existante garde son nom jusqu’à ce que vous le changiez dans l’assistant.

Une seule clé suffit pour tout, mais vous pouvez en créer plusieurs, par exemple une par personne.

## Ce que signifient les niveaux

- **Lire** pour le blog et les pages : les articles et les pages publiés.
- **Lire** pour les cours : la description, les titres des modules et des leçons, et le texte des leçons en aperçu gratuit. Les leçons de coaching nécessitent la case ci-dessous. Les cours hors catalogue ne sont pas inclus.
- **Lire** pour le design : les couleurs, les polices et les formes.
- **Lire et déposer des brouillons** pour le blog et les pages : l’assistant peut aussi écrire des brouillons et proposer des modifications d’articles et de pages existants. Voir ci-dessous.
- **Lire et déposer des brouillons** pour le design : l’assistant peut aussi déposer des propositions, que vous essayez et enregistrez sous **Design**.

Le contenu que les visiteurs ne peuvent pas voir est laissé de côté. Cela vaut aussi pour un module que vous avez désactivé, et pour tout le contenu tant que le site est fermé.

## Brouillons pour le blog et les pages

Un brouillon de l’assistant n’est jamais visible par les visiteurs. Il porte la mention **Brouillon de l’IA** sous **Blog** ou **Pages**, et **De l’IA** au-dessus de la liste du blog n’affiche que ces brouillons. Lisez-le en entier, vérifiez les faits, les liens et les citations, et publiez-le vous-même. **Publier** dans la liste du blog ouvre d’abord le brouillon. Il peut être choisi pour une campagne une fois que vous l’avez ouvert et enregistré, car une campagne publie ses articles toute seule.

- L’assistant peut modifier un brouillon qu’il a déposé, jusqu’à ce que vous l’enregistriez, le publiiez ou le programmiez. Ensuite, il est à vous.
- Si vous lui demandez de modifier quelque chose que vous avez écrit, ou qui est ou a été publié, il propose une modification (voir ci-dessous) ou dépose un nouveau brouillon. Il ne touche jamais à l’original.
- Une clé ne peut pas modifier les brouillons d’une autre clé.
- Il écrit du texte et construit des pages avec les blocs ordinaires. Il ne peut utiliser que des images qui se trouvent déjà dans votre médiathèque. C’est vous qui ajoutez les noms des personnes citées.
- Il peut ajouter un film de YouTube, Vimeo ou Bunny Stream, sur une page ou en haut d’un article, si vous lui donnez l’adresse. Un lien Vimeo privé fonctionne aussi. Les autres adresses sont refusées.
- Lorsque vous ouvrez un brouillon avec un film, vous voyez en haut de quel film il s’agit. Les films de Bunny et les liens Vimeo privés sont accompagnés d’un avertissement : ils peuvent faire partie d’un cours payant, et tout le monde peut les voir une fois que vous publiez.
- L’assistant voit qu’il y a un film, mais pas son adresse. S’il modifie un brouillon avec un film, donnez-lui à nouveau l’adresse ; sinon, le film disparaît.
- Une clé peut enregistrer 60 fois par heure, et 100 brouillons de l’IA non traités au maximum peuvent attendre en même temps.

Sous **Connexions** → **Assistants IA** → **Ce que les assistants ont modifié**, vous voyez quelle clé a déposé ou modifié quel brouillon, ou proposé une modification, même après le retrait d’une clé.

Pour partir de vos propres brouillons, l’assistant doit être autorisé à les lire : cochez la case ci-dessous.

## Modifications proposées d’articles et de pages existants

Avec **Lire et déposer des brouillons**, l’assistant peut aussi proposer une modification d’un article ou d’une page existants, quelle que soit la personne qui les a écrits. Les pages intégrées comme la page d’accueil sont incluses, pas les pages de campagne. Les visiteurs ne voient aucune différence tant que vous n’avez pas appliqué la proposition et enregistré.

1. **Proposition de l’IA** signale l’article ou la page sous **Blog** ou **Pages**. Ouvrez-les avec le crayon.
2. En haut, vous voyez l’explication de l’assistant et tout ce qui est ajouté, modifié, déplacé ou retiré, et vous pouvez en afficher un aperçu. Les liens sont écrits avec leur adresse : vérifiez où ils mènent.
3. **Appliquer** place la proposition dans l’éditeur. Rien n’est encore enregistré. Vérifiez-la, modifiez ce que vous voulez, puis enregistrez ou publiez comme d’habitude, avec les mêmes contrôles que toujours. La proposition est retirée lorsque vous enregistrez.
4. **Rejeter** supprime la proposition et laisse la page telle quelle.

- Si quelqu’un a modifié la page depuis la proposition, vous en êtes informé. Ce qui semble retiré peut alors être un travail plus récent que l’assistant n’a jamais vu.
- Pour une page, la proposition peut concerner une langue dans laquelle la page n’existe pas encore. Choisissez **Examiner la proposition** sous **Pages**. La page est créée dans cette langue lorsque vous enregistrez. Pour un article dans une autre langue, l’assistant dépose un nouveau brouillon.
- L’assistant ne peut pas changer les films, les images dans un texte ni les noms des personnes citées. Ils sont repris de l’original. Il peut déplacer ou retirer le bloc ou la citation dont ils font partie, et vous êtes alors averti. Vous êtes aussi averti lorsque les mots d’une citation avec un nom ou une photo ont changé, et lorsqu’un réglage modifié montrerait aux visiteurs quelque chose qui est enregistré mais masqué aujourd’hui, par exemple davantage de citations.
- L’alignement et les couleurs d’un texte que l’assistant a réécrit sont perdus. L’endroit vous est indiqué.
- Une nouvelle proposition de la même clé pour la même page remplace la précédente. 50 propositions au maximum peuvent attendre en même temps, et elles comptent dans les 60 enregistrements par heure.
- Si vous supprimez l’article ou la page, ses propositions sont également supprimées.

## Contenu non publié

Cochez **Peut aussi lire le contenu non publié** si l’assistant doit vous aider avec des contenus qui ne sont pas encore publics : les brouillons, les cours non publiés et hors catalogue, les articles à venir et toutes les leçons, y compris celles que vos participants paient. La case est décochée au départ.

## Où va le texte

Ce que l’assistant lit est envoyé au service d’IA que vous avez connecté, et les conditions de cette entreprise s’appliquent. Les textes sont envoyés tels que vous les avez écrits : demandez-vous s’ils contiennent des noms, des citations ou des liens qui ne devraient pas être partagés.

L’assistant n’a pas accès aux participants, aux réflexions, aux listes d’e-mails, aux paiements, aux prix ni aux paramètres. Il ne reçoit pas les pièces jointes, ni les adresses des vidéos du cours, les liens de réunion ou les réponses aux quiz. Il ne peut rien publier ni supprimer, ni modifier ce que voient les visiteurs.

## Informez vos visiteurs

Si l’assistant peut lire du contenu sur votre site, ajoutez ce texte à votre page de confidentialité, en indiquant le service et l’entreprise. Il est aussi affiché lorsque vous créez une clé.

> Nous utilisons [service] de [entreprise] pour nous aider à travailler sur le contenu de ce site. Ce service peut lire des textes tels que les cours, les articles de blog et les pages et, dans certains cas, du contenu qui n’est pas encore publié. Il peut aussi rédiger des brouillons d’articles de blog et de pages et proposer des modifications de ceux qui existent, qu’une personne lit avant toute publication. Il n’a pas accès aux données des participants, aux réflexions, aux listes d’e-mails ni aux paiements. Si un texte contient des données personnelles, par exemple un nom dans une citation, le service peut les traiter.

## Modifier ou retirer une clé

La liste montre ce que chaque clé peut faire et quand elle a été utilisée pour la dernière fois. Le crayon modifie l’accès, et le changement s’applique dès la prochaine requête de l’assistant. La corbeille retire la clé, et l’assistant ne peut plus se connecter. Ses brouillons et ses propositions restent. La date d’expiration ne peut pas être déplacée : créez plutôt une nouvelle clé.

Les clés que vous avez créées auparavant pour le design continuent de fonctionner, avec un accès au design uniquement.
