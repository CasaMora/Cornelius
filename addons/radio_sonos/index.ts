/**
 * Radio Sonos (module perso d'Anatole) : cherche un poste dans l'annuaire libre Radio Browser
 * et le fait jouer sur les Sonos de la maison, par un webhook local de Home Assistant.
 * Différent du module « radio » du magasin, qui joue sur le haut-parleur du miroir.
 */
import { AddonCollectError, type AddonDefinition } from '#cornelius/addons';
import { compile } from '#cornelius/validation';
import configSchema from './config.schema.json' with { type: 'json' };
import dataSchema from './data.schema.json' with { type: 'json' };

type RadioSonosConfig = { webhookUrl: string; pays: string };
type RadioSonosData = {
  kind: 'joue' | 'pret';
  demande: string | null;
  nom: string | null;
  piece: string | null;
  codec: string | null;
};

type Station = {
  name: string;
  url_resolved: string;
  codec: string;
  hls: number;
  clickcount: number;
  countrycode: string;
};

const validateStations = compile<Station[]>({
  type: 'array',
  items: {
    type: 'object',
    required: ['name', 'url_resolved', 'codec', 'hls', 'clickcount'],
    properties: {
      name: { type: 'string' },
      url_resolved: { type: 'string' },
      codec: { type: 'string' },
      hls: { type: 'integer' },
      clickcount: { type: 'integer' },
      countrycode: { type: 'string' },
    },
  },
});

const annuaire = 'https://de1.api.radio-browser.info/json/stations/search';
/** Formats que les Sonos lisent en flux direct (pas de HLS). */
const codecsLus = new Set(['MP3', 'AAC', 'AAC+']);
const pieces = ['sejour', 'cuisine', 'jardin', 'partout'] as const;
const nomsPieces: Record<string, string> = {
  sejour: 'le séjour',
  cuisine: 'la cuisine',
  jardin: 'le jardin',
  partout: 'toute la maison',
};

const plier = (texte: string) =>
  texte
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

/** Nom exact d'abord (« fip », « radio fip »), puis début de nom, puis le reste ; ensuite popularité. */
function rang(station: Station, demande: string): number {
  const nom = plier(station.name);
  const cibles = [demande, `radio ${demande}`];
  if (cibles.includes(nom)) return 3;
  if (cibles.some((cible) => nom.startsWith(`${cible} `))) return 2;
  return nom.includes(demande) ? 1 : 0;
}

async function chercher(
  context: Parameters<AddonDefinition<RadioSonosConfig, RadioSonosData>['collect']>[0],
  champ: 'name' | 'tag',
  valeur: string,
  pays: string | null,
): Promise<Station[]> {
  const params = new URLSearchParams({
    [champ]: valeur,
    order: 'clickcount',
    reverse: 'true',
    hidebroken: 'true',
    limit: '40',
  });
  if (pays) params.set('countrycode', pays);
  const response = await context.http.fetch({
    url: `${annuaire}?${params.toString()}`,
    signal: context.signal,
    timeoutMs: 8000,
    maxBytes: 512 * 1024,
    cacheMs: 10 * 60_000,
  });
  if (response.status !== 200)
    throw new AddonCollectError('unavailable', 'L’annuaire des radios ne répond pas.', true);
  let payload: unknown;
  try {
    payload = response.json();
  } catch {
    throw new AddonCollectError('malformed', 'Réponse de l’annuaire des radios illisible.');
  }
  if (!validateStations(payload))
    throw new AddonCollectError('malformed', 'Liste de radios invalide.');
  return payload.filter(
    (station) =>
      station.hls === 0 &&
      codecsLus.has(station.codec.toUpperCase()) &&
      /^https?:\/\//u.test(station.url_resolved),
  );
}

const addon: AddonDefinition<RadioSonosConfig, RadioSonosData> = {
  id: 'radio_sonos',
  apiVersion: 1,
  version: '1.0.0',
  sourceLabel: 'Radio Browser',
  display: {
    name: 'Radio Sonos',
    description: 'Joue un poste de radio, par son nom ou son genre, sur les Sonos de la maison.',
    icon: 'music',
    group: 'home',
    keywords: ['radio', 'sonos', 'musique', 'poste', 'station'],
    example: { label: 'Radio sur les Sonos', ref: 'sonos' },
    spoken: { head: 'la radio', repeats: ['radio', 'sonos'] },
  },
  configVersion: 1,
  configSchema,
  configDefaults: { webhookUrl: '', pays: 'FR' },
  dataVersion: 1,
  dataSchema,
  freshMs: 5 * 60_000,
  tools: [
    {
      name: 'jouer',
      description:
        'Mettre une radio sur les enceintes Sonos de la maison (jamais sur le haut-parleur de ' +
        'l’entrée). « mets Nostalgie », « mets FIP dans la cuisine », « mets du jazz partout », ' +
        '« mets la radio ». query : le nom du poste (« Nostalgie », « RTL2 », « Radio FG ») ou, ' +
        'avec genre vrai, un genre en anglais ou français (« jazz », « classical », « rock »). ' +
        'Sans poste précisé, query « Radio FG ». piece : sejour par défaut. Après l’appel, ' +
        'dire en une phrase le poste trouvé et la pièce. Pour arrêter, lancer le script ' +
        '« Anatole – Couper la musique ».',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceRef', 'query'],
        properties: {
          instanceRef: { type: ['string', 'null'] },
          query: { type: 'string' },
        },
      },
      query: { maxLength: 120 },
      arguments: {
        piece: {
          type: 'string',
          enum: [...pieces],
          description: 'Où jouer : sejour, cuisine, jardin ou partout. Séjour par défaut.',
        },
        genre: {
          type: 'boolean',
          description: 'Vrai si query est un genre (« du jazz ») plutôt qu’un nom de poste.',
        },
      },
    },
  ],
  async collect(context) {
    const { webhookUrl, pays } = context.config;
    if (!webhookUrl)
      throw new AddonCollectError('config_invalid', 'Adresse du webhook Home Assistant manquante.');
    if (context.query === undefined)
      return {
        data: { kind: 'pret', demande: null, nom: null, piece: null, codec: null },
        source: { provider: 'radio-browser', sourceId: 'sonos' },
      };

    const demande = plier(context.query);
    const genre = context.args?.genre === true;
    const piece = typeof context.args?.piece === 'string' ? context.args.piece : 'sejour';
    if (!demande) throw new AddonCollectError('invalid_params', 'Poste de radio manquant.');

    const champ = genre ? 'tag' : 'name';
    let stations = await chercher(context, champ, demande, pays);
    if (!stations.length) stations = await chercher(context, champ, demande, null);
    if (!stations.length)
      throw new AddonCollectError('not_found', `Aucun poste « ${context.query} » trouvé.`);
    const choisi = genre
      ? stations[0]!
      : [...stations].sort(
          (a, b) => rang(b, demande) - rang(a, demande) || b.clickcount - a.clickcount,
        )[0]!;
    const nom = choisi.name.trim().slice(0, 120);

    const response = await context.http.fetch({
      url: webhookUrl,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: choisi.url_resolved, name: nom, piece }),
      signal: context.signal,
      timeoutMs: 8000,
      maxBytes: 16 * 1024,
    });
    if (response.status !== 200)
      throw new AddonCollectError(
        'unavailable',
        `Home Assistant n’a pas accepté la radio (HTTP ${response.status}).`,
        true,
      );
    return {
      data: {
        kind: 'joue',
        demande: context.query.slice(0, 200),
        nom,
        piece,
        codec: choisi.codec.slice(0, 20),
      },
      source: { provider: 'radio-browser', sourceId: 'sonos' },
    };
  },
  present(snapshot) {
    const data = snapshot.data;
    if (!data || data.kind === 'pret')
      return {
        title: 'Radio Sonos',
        primaryValue: null,
        subtitle: 'Prête',
        description: null,
        items: [],
        summary: 'La radio des Sonos est prête.',
        sources: ['radio-browser.info'],
      };
    const ou = nomsPieces[data.piece ?? 'sejour'] ?? 'le séjour';
    return {
      title: 'Radio Sonos',
      primaryValue: data.nom,
      subtitle: `Sur les Sonos : ${ou}`,
      description: null,
      items: [],
      summary: `${data.nom} est lancée sur les Sonos, ${ou}.`,
      sources: ['radio-browser.info'],
    };
  },
};

export default addon;
