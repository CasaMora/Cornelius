# Module Énergie

Le module Énergie lit, dans Home Assistant, la charge des batteries domestiques, la production solaire et la consommation de la maison. Il fonctionne avec n’importe quelle installation déjà présente dans Home Assistant (batteries de toute marque, onduleurs, compteur) : il ne lit que des capteurs, sans rien piloter. Cette fiche s’adresse à la personne qui règle le miroir et à celle qui lit le code du module (identifiant `energie`).

## Ce que fait le module

- Il répond à « où en sont les batteries ? » en une phrase : « Batteries à 85 %, en charge à 1,2 kW, le solaire produit 2,4 kW. »
- Il affiche une carte « Énergie » : charge des batteries, production solaire, consommation de la maison, puissance réseau et énergie encore disponible au-dessus de la réserve.
- Avec « Afficher en permanence sur le miroir », il montre une petite jauge : la charge en %, une flèche de charge ou de décharge, le solaire et la maison.
- Un relevé reste en cache 30 secondes.

## Jeton requis

Le module a besoin d’un jeton d’accès longue durée de Home Assistant (profil de l’utilisateur, en bas de page : « Jetons d’accès longue durée »). Un utilisateur sans droits d’administration suffit. Collez-le dans la carte du module, dans l’administration, ou ajoutez-le dans le fichier `.env` puis redémarrez Cornelius :

```ini
ENERGIE_HA_TOKEN=votre-jeton
```

## Réglages d’une source

Dans **Modules → Énergie → Ajouter une source** :

| Réglage                            | Effet                                                                        | Par défaut |
| ---------------------------------- | ---------------------------------------------------------------------------- | ---------- |
| Adresse de Home Assistant          | Par exemple `http://homeassistant.local:8123`, sans chemin                   | vide       |
| Batteries                          | Un capteur de charge (%) par batterie, avec sa capacité en kWh (facultative) | une ligne  |
| Puissance des batteries            | Capteurs de puissance (W ou kW), additionnés                                 | aucun      |
| Sens de la puissance des batteries | Ce que signifie une valeur positive : charge ou décharge                     | charge     |
| Production solaire                 | Capteurs de puissance instantanée (W ou kW), additionnés                     | aucun      |
| Consommation de la maison          | Un capteur de puissance                                                      | aucun      |
| Puissance réseau                   | Positive quand la maison tire sur le réseau, négative quand elle injecte     | aucun      |
| Réserve des batteries (%)          | Charge en dessous de laquelle les batteries ne se déchargent plus            | 10         |

Quand chaque batterie a sa capacité, la charge affichée est la moyenne pondérée par les capacités (une batterie de 10 kWh compte plus qu’une de 2 kWh), et le module calcule l’énergie disponible. Sans capacité, c’est la moyenne simple. Si l’installation fournit déjà un capteur de charge globale, une seule ligne suffit.

Les unités W, kW et MW sont reconnues. Un capteur indisponible est signalé dans le relevé sans bloquer les autres ; s’il ne reste aucune batterie lisible, le relevé échoue avec une erreur claire.

## Annonces

Les réglages suivants servent aux annonces automatiques, si la version de Cornelius sait les faire (le module, lui, ne fait que lire) :

| Réglage                     | Effet                                                                                           | Par défaut                        |
| --------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------- |
| Annonce du matin            | Heure du point sur les batteries                                                                | 09:00                             |
| Batteries bien chargées (%) | À partir de ce niveau, le point du matin ajoute le conseil                                      | 80                                |
| Conseil du matin            | Par exemple « tu peux lancer la piscine »                                                       | tu peux lancer les gros appareils |
| Batteries pleines (%)       | Annonce quand ce niveau est atteint                                                             | 95                                |
| Vérification du soir        | À partir de cette heure, alerte si les batteries risquent d’être vides avant les heures creuses | 19:00                             |
| Début des heures creuses    | Fin de la période surveillée le soir                                                            | 22:30                             |
| Début et fin du silence     | Aucune annonce entre ces deux heures                                                            | 22:00 – 07:00                     |
| Annonces de l’énergie       | Les coupe toutes                                                                                | activées                          |

Chaque annonce n’est faite qu’une fois par jour. L’alerte du soir compare l’énergie restante au-dessus de la réserve à la décharge du moment (ou, sans capteur de puissance des batteries, à la consommation non couverte par le solaire).

## Outil vocal et affichage permanent

L’outil s’appelle `energie__read`, en lecture seule. La jauge permanente n’apparaît, comme toutes les informations permanentes, que lorsqu’une présence est détectée devant le miroir.

## Voir aussi

- [Les modules](../../docs/modules/README.md)
- [Configuration](../../docs/reference/configuration.md)
- [Référence du contrat des modules](../../docs/modules/reference.md)
- Code : [index.ts](index.ts), [config.schema.json](config.schema.json)
