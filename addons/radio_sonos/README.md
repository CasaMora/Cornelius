# Module Radio Sonos (Anatole)

Module perso : « Anatole, mets Nostalgie dans la cuisine » cherche le poste dans l'annuaire libre
[Radio Browser](https://www.radio-browser.info) (sans clé), puis l'envoie à Home Assistant par un
webhook local ; l'automatisation « Anatole → radio demandée à la voix sur les Sonos » le joue sur la
Sonos de la pièce (séjour par défaut, cuisine, jardin ou partout).

Le module « radio » du magasin joue, lui, sur le haut-parleur du miroir : ce n'est pas ce qu'on veut.

Réglages d'une source : l'adresse du webhook (`http://<HA>:8123/api/webhook/<id>`) et le pays
cherché d'abord (`FR`). Seuls les flux MP3/AAC directs sont retenus (les Sonos ne lisent pas le HLS).
