# Anatole 🐰 : un majordome à la Jarvis, basé sur Cornelius

**Anatole** est l'assistant vocal de l'entrée de notre maison. Il est construit sur [Cornelius](https://github.com/lfpoulain/Cornelius), l'assistant des [Frères Poulain](https://github.com/lfpoulain), et porte le nom du lapin bélier de la famille. Il écoute, répond, pilote la maison avec Home Assistant, et voit qui arrive grâce aux caméras.

> 🎬 Toute l'installation est racontée en vidéo sur la chaîne YouTube **[La Maison d'Eric](https://www.youtube.com/@LaMaisonDEric)**.

<p align="center"><img src="anatole/orbe-anatole.png" alt="L'écran d'Anatole : le lapin holographique au centre de l'orbe, l'heure, la météo, le solaire et les batteries" width="360"></p>

## Ce qu'Anatole ajoute à Cornelius

| | Fonction | Où c'est dans le code |
|---|---|---|
| 🐰 | **Un lapin holographique** en 3D filaire au cœur de l'orbe : il cligne des yeux en veille, s'éveille quand on l'appelle, s'anime quand il parle | `web/components/AnatoleRabbit.tsx`, `anatole-mesh.json` |
| 📟 | **Un tableau de bord façon Jarvis** autour de l'orbe : heure, météo, production solaire, batteries et consommation, lus dans Home Assistant | `web/components/AnatoleHud.tsx`, route `/api/anatole/hud` |
| 🗣️ | **Le mot d'appel « Anatole »**, entraîné avec [wakeword-generator](https://github.com/lfpoulain/wakeword-generator), puis affiné avec de vrais enregistrements de nos voix | modèle local, hors du dépôt |
| 📢 | **Des annonces vocales envoyées par Home Assistant** (MQTT `anatole/annonce`) : « Untel vient d'arriver », la sonnette, des batteries faibles, du surplus solaire… Le texte s'affiche aussi sous l'orbe | `server/anatole-announce.ts` |
| 🚗 | **Qui arrive ?** [Frigate](https://frigate.video) lit les plaques des voitures de la famille et donne le sens (arrivée ou départ), et Home Assistant fait parler Anatole | automatisations Home Assistant |
| 📻 | **La radio sur les Sonos** : « Anatole, mets Nostalgie dans la cuisine ». Le poste est cherché dans l'annuaire libre Radio Browser, puis joué sur les Sonos par un webhook Home Assistant | `addons/radio_sonos/` |
| 🪟 | **Les volets pièce par pièce** et des scènes (Départ, Retour, Soirée), par des scripts Home Assistant | scripts Home Assistant |
| 🔐 | **L'accès à distance par Tailscale**, sans rien ouvrir sur Internet | `server/network.ts` |

## Le matériel

- **GEEKOM GT1 Mega** (Intel Core Ultra, iGPU Arc) : Cornelius et Frigate (détection OpenVINO, environ 6 ms par image).
- **Écran tactile 15,6"** en portrait, en mode kiosque.
- **Jabra Speak2 55**, pour le micro et le haut-parleur.
- **Webcam 8 MP**, pour la reconnaissance des visages de Cornelius.
- **Home Assistant** sur un NUC à part, quatre caméras (Reolink et un interphone Fibaro), des Sonos.

## Principe

Toutes les personnalisations sont dans des **fichiers à part** (`Anatole…`, `anatole-…`, `addons/radio_sonos/`), avec très peu de changements dans le cœur de Cornelius. Les mises à jour des Frères Poulain restent ainsi faciles à reprendre. Le travail se trouve sur la branche [`anatole`](https://github.com/CasaMora/Cornelius/tree/anatole).

Les clés, mots de passe, plaques et adresses de la maison ne sont **jamais** dans le dépôt : ils restent dans le fichier `.env` et la configuration locale.

## Licence

Cornelius est distribué sous licence [PolyForm Noncommercial](../LICENSE) : usage personnel uniquement. Merci aux Frères Poulain pour Cornelius, et à la communauté openWakeWord, Frigate et Home Assistant.
