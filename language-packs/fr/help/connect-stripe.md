# Connecter Stripe

Stripe gère les paiements par carte pour les cours, les services et les événements. Sans Stripe, vous pouvez quand même proposer des cours et des événements gratuits.

1. Créez un compte chez Stripe et complétez les informations d’identité et bancaires demandées. Commencez en mode test pour pouvoir essayer un achat sans argent réel.
2. La plateforme a besoin de deux éléments de votre compte Stripe : une clé secrète et une clé de signature pour un webhook. Ils sont secrets et ne se saisissent jamais dans l’admin. Ils sont configurés sur le serveur par la personne qui a installé ou qui héberge votre plateforme. Confiez-lui cette tâche ou demandez à l’assistance.
3. Dans Stripe, créez un webhook qui pointe vers l’adresse de paiement de votre plateforme, selon les indications de votre hébergeur.
4. Ouvrez **Connexions** dans l’admin. La carte Intégrations montre ce qui est configuré. Stripe apparaît comme « À vérifier côté serveur » car le navigateur ne peut pas voir les clés.
5. Faites un achat test avec l’une des cartes de test de Stripe avant de passer aux clés réelles.

## Taxe

Dans l’onglet **Paiements**, section **Paramètres de paiement**, vous définissez votre profil fiscal : pays, taux, nom (par exemple TVA), si les prix comprennent la taxe et si vous êtes assujetti à la taxe. Le plus simple est de choisir des prix taxe comprise. Le prix est alors le total.

Si vous laissez Stripe Tax calculer la taxe, il doit être activé dans votre compte Stripe et entraîne un coût supplémentaire par paiement. Les prix hors taxe nécessitent aussi des immatriculations fiscales dans Stripe.

## Si vous ne voulez pas encore vendre

Vous pouvez désactiver le module de paiement sous **Paramètres** → Modules. L’onglet Paiements, avec le profil fiscal, est alors masqué. Le contenu payant reste visible, mais sans prix ni bouton d’achat, avec un bouton Nous contacter à la place. Les personnes qui ont déjà acheté gardent leur accès.

Les remboursements se font dans l’onglet **Paiements**. Ils passent par Stripe et ne peuvent pas être annulés.
