# Supprimer les anciens achats

Le site conserve les pièces relatives aux achats au moins 7 ans après la fin de l’année civile à laquelle elles se rapportent. C’est la règle en Suède. D’autres pays ont d’autres règles : vérifiez la durée exigée dans le vôtre. Avec 7 ans, un achat de 2026 est conservé jusqu’à fin 2033. Ensuite, il y a rarement une raison de les garder, et les données personnelles ne doivent pas être conservées plus longtemps que nécessaire.

Le site peut supprimer les anciens enregistrements chaque nuit. **Cette fonction est désactivée tant que vous ne l’activez pas.**

## L’activer

1. Ouvrez **Paramètres** dans l’admin et trouvez **Anciens achats**.
2. Vérifiez le nombre d’années. Il peut être de 7 ou plus, jamais moins. Choisissez davantage si votre exercice comptable ne correspond pas à l’année civile.
3. Regardez le décompte. Il montre combien d’enregistrements sont assez anciens aujourd’hui et quel âge ils ont. Compter ne change rien.
4. Assurez-vous que votre comptabilité a ce qu’il lui faut pour ces années.
5. Choisissez **Activer la suppression** et confirmez. La première suppression a lieu la nuit suivante.

Vous pouvez la désactiver à tout moment. Les enregistrements déjà supprimés ne peuvent pas être restaurés.

## Ce qui est supprimé

- Les paiements, les achats de services, les factures, les inscriptions payantes aux événements et les relevés des formateurs.
- C’est la date la plus récente qui compte. Si un achat de 2026 a été remboursé en 2027, il est conservé jusqu’à fin 2034. Une exception : si un paiement a été remboursé en plusieurs fois, c’est la date du premier remboursement qui compte, pas celles des suivants.
- Les paiements commencés mais jamais terminés, et toujours « En attente » après toutes ces années, sont aussi supprimés.
- 10 000 enregistrements de chaque type au maximum sont supprimés par nuit. Le reste suit les nuits suivantes.

## Ce qui est conservé

- **Cours :** les participants gardent leurs cours et leur progression tant qu’ils ont un compte.
- **Services :** un acheteur qui a un compte garde le service. Seuls les montants et les données de facturation sont retirés.
- **Factures impayées**, quel que soit leur âge. Marquez une facture comme payée ou annulez-la, et les années sont comptées à partir de ce jour.
- **Stripe :** rien n’y est supprimé.

Les totaux des revenus et des achats dans l’admin baissent, car les enregistrements supprimés ne sont plus comptés. Notez d’abord les totaux si vous voulez vous en souvenir.
