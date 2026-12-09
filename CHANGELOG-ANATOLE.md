# Historique d'Anatole

Anatole est la version de [Cornelius](https://github.com/lfpoulain/Cornelius) de la maison d'Eric (branche `anatole`). Ce fichier ne liste que ce qu'Anatole ajoute ; les changements de Cornelius sont dans [CHANGELOG.md](CHANGELOG.md).

## Anatole 1.0 · 2026-12-09

Basé sur Cornelius 0.4.1, avec des correctifs repris de la 0.5.0.

**Ajouté**

- **Identité** : nom « Anatole » dans les titres et l'administration, numéro de version propre (`shared/anatole.ts`).
- **Lapin holographique** au cœur de l'orbe, et **tableau de bord façon Jarvis** (heure, météo, solaire, batteries, consommation).
- **Mot d'appel « Anatole »**, entraîné sur la voix de la famille.
- **Annonces vocales envoyées par Home Assistant** (MQTT `anatole/annonce`), avec un second essai si la synthèse vocale est lente.
- **L'écran qui montre qui sonne** : caméra du visiteur affichée 60 s.
- **Rechargement automatique de l'écran** après une mise à jour (proposé en #82).
- **Module Radio Sonos** : un poste par son nom ou son genre sur les Sonos.
- **Accès à distance par Tailscale**.
- **Jusqu'à 120 appareils Home Assistant** au lieu de 100.

**Repris d'autres contributeurs, avant leur publication**

- Reconnaissance de la voix et caméra seulement au mot d'appel (LucQuebec, #69 / #81).
- Étapes « menton haut / bas » fiables pour l'enregistrement du visage (LucQuebec, #71 / #80).
- Fin de conversation sur « merci » et mot de fin (NeuTroNBZh, Frères Poulain).
- État des capteurs Home Assistant lu jusqu'à 255 caractères (Cornelius 0.5.0, ticket #74 signalé par CasaMora).

**Sécurité**

- ws 8.23.1, fastify 5.12.8, @fastify/websocket 11.3.8, vite 8.4.1 (proposé en #79).
