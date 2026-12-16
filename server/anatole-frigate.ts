/**
 * Version perso « Anatole » : montrer sur le miroir les passages filmés par Frigate.
 *
 * L'outil `cameras__montrer` retrouve un passage dans Frigate (« montre-moi le livreur de tout à
 * l'heure », « qui a sonné », « la voiture de Kessou ce matin ») et l'affiche sur le miroir : la
 * photo du passage, puis sa courte animation, ou la vidéo complète si on la demande. Le modèle ne
 * reçoit que l'heure, la caméra et le prénom reconnu, jamais l'image. Réservé aux personnes
 * reconnues du foyer. Frigate tourne sur la même machine : rien ne sort de la maison.
 *
 * Activé par ANATOLE_FRIGATE_URL (par exemple http://172.18.0.2:5000).
 */
import { toolResult, type ToolResult } from '../shared/addons.js';
import { compile } from '../shared/validation.js';

export const SHOW_TOOL = 'cameras__montrer';
/** Identifiant d'un passage Frigate (« 1797347704.412994-vsyisp »). */
export const FRIGATE_EVENT_ID = /^\d{9,11}\.\d{1,7}-[a-z0-9]{4,12}$/;

export interface FrigateEvent {
  id: string;
  camera: string;
  label: string;
  sub_label: unknown;
  start_time: number;
  end_time: number | null;
  has_clip: boolean;
  has_snapshot: boolean;
}

export interface ShownEvent {
  id: string;
  camera: string;
  title: string;
  seconds: number;
  video: boolean;
}

interface ShowArgs {
  sujet: 'livreur' | 'sonnette' | 'passage';
  camera: string | null;
  objet: 'personne' | 'voiture' | null;
  qui: string | null;
  heure: string | null;
  jour: 'aujourd_hui' | 'hier' | null;
  video: boolean;
}

export interface FrigateShowDeps {
  url: string;
  cameras: string[];
  fetchJson: (url: string, signal: AbortSignal) => Promise<unknown>;
  /** Affiche le passage sur le miroir (voir anatole-announce.ts). */
  show: (event: ShownEvent) => void;
  /** Derniers colis signalés par le service anatole-colis (identifiants Frigate). */
  parcels: () => { id: string; at: number }[];
  /** Dernières sonneries (heure, en ms). */
  rings: () => { camera: string; at: number }[];
  now?: () => number;
  /** Journal d'Anatole : une ligne par recherche (demande, puis passage trouvé ou non). */
  log?: (event: string, details: Record<string, unknown>) => void;
}

const LABELS = { personne: 'person', voiture: 'car' } as const;
const NAMES: Record<string, string> = {
  portail: 'au portail',
  portillon: 'au portillon',
  parking: 'au parking',
  piscine: 'à la piscine',
  terrasse: 'sur la terrasse',
};
const SHOW_SECONDS = 35;
const VIDEO_MAX_SECONDS = 90;

function subLabel(event: FrigateEvent): string {
  const value = event.sub_label;
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return '';
}

function clock(at: number): string {
  const date = new Date(at);
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${date.getHours()} h ${minutes}`;
}

/** Début et fin de la fenêtre de recherche (ms), selon le jour demandé. */
export function window(jour: ShowArgs['jour'], now: number): { after: number; before: number } {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (jour === 'aujourd_hui') return { after: midnight.getTime(), before: now };
  if (jour === 'hier')
    return { after: midnight.getTime() - 86_400_000, before: midnight.getTime() };
  return { after: now - 86_400_000, before: now };
}

/** Le passage le plus proche de l'heure demandée (« 16:15 »), sinon le plus récent. */
export function choose(
  events: FrigateEvent[],
  heure: string | null,
  reference: number,
): FrigateEvent | null {
  const usable = events.filter((event) => event.has_snapshot);
  if (!usable.length) return null;
  if (!heure) return usable.reduce((a, b) => (b.start_time > a.start_time ? b : a));
  const [h, m] = heure.split(':').map(Number);
  const target = new Date(reference);
  target.setHours(h!, m!, 0, 0);
  const at = target.getTime() / 1000;
  return usable.reduce((a, b) =>
    Math.abs(b.start_time - at) < Math.abs(a.start_time - at) ? b : a,
  );
}

export class AnatoleFrigate {
  private readonly validArgs;
  private readonly schema;
  private readonly now: () => number;
  constructor(private readonly deps: FrigateShowDeps) {
    this.now = deps.now ?? Date.now;
    this.schema = {
      type: 'object',
      additionalProperties: false,
      required: ['sujet', 'camera', 'objet', 'qui', 'heure', 'jour', 'video'],
      properties: {
        sujet: { type: 'string', enum: ['livreur', 'sonnette', 'passage'] },
        camera: { type: ['string', 'null'], enum: [...deps.cameras, null] },
        objet: { type: ['string', 'null'], enum: ['personne', 'voiture', null] },
        qui: { type: ['string', 'null'], maxLength: 40 },
        heure: { type: ['string', 'null'], pattern: '^([01]?\\d|2[0-3]):[0-5]\\d$' },
        jour: { type: ['string', 'null'], enum: ['aujourd_hui', 'hier', null] },
        video: { type: 'boolean' },
      },
    };
    this.validArgs = compile<ShowArgs>(this.schema);
  }

  tools(recognized = true) {
    if (!recognized) return [];
    return [
      {
        name: SHOW_TOOL,
        description:
          'Montrer sur le miroir un passage filmé par les caméras (Frigate) : la photo puis une courte animation, ou la vidéo complète si on la demande (video: true seulement dans ce cas). ' +
          'sujet : « livreur » pour un colis ou un livreur (« montre-moi le livreur de tout à l’heure »), « sonnette » pour la personne qui a sonné, sinon « passage ». ' +
          `camera parmi ${this.deps.cameras.join(', ')} ou null ; objet « personne » ou « voiture » ou null ; qui : prénom reconnu (« Kessou ») ou null ; ` +
          'heure « HH:MM » quand une heure est dite (« vers 16 h 15 »), sinon null ; jour « aujourd_hui », « hier » ou null (dernières 24 h). ' +
          'Après l’affichage, dire en une phrase ce qui est montré (heure, endroit, personne si reconnue) ; ne jamais décrire l’image, tu ne la vois pas. Sans résultat, le dire simplement.',
        parameters: this.schema as Record<string, unknown>,
      },
    ];
  }

  handles(name: string): boolean {
    return name === SHOW_TOOL;
  }

  async run(args: unknown, signal: AbortSignal, recognized = true): Promise<ToolResult> {
    if (!recognized)
      return fail('Les caméras sont réservées aux personnes reconnues du foyer.', 'forbidden');
    if (!this.validArgs(args)) return fail('Demande de caméra invalide.', 'invalid_params');
    try {
      const event = await this.find(args, signal);
      const demande = {
        sujet: args.sujet,
        camera: args.camera,
        objet: args.objet,
        qui: args.qui,
        heure: args.heure,
        jour: args.jour,
        video: args.video,
      };
      this.deps.log?.('Caméras : recherche d’un passage', {
        ...demande,
        trouve: event
          ? `${event.camera} ${clock(event.start_time * 1000)}${subLabel(event) ? ` (${subLabel(event)})` : ''}`
          : 'aucun',
      });
      if (!event)
        return toolResult('empty', 'Aucun passage correspondant n’a été filmé.', {
          result: { found: false },
        });
      // « Livreur – colis » est une classification, pas un prénom.
      const who = /^livreur/i.test(subLabel(event)) ? '' : subLabel(event);
      const place = NAMES[event.camera] ?? event.camera;
      const at = event.start_time * 1000;
      const video = args.video && event.has_clip;
      const length = event.end_time ? event.end_time - event.start_time : 30;
      this.deps.show({
        id: event.id,
        camera: event.camera,
        title: `${args.sujet === 'livreur' ? '📦 ' : ''}${event.camera.charAt(0).toUpperCase()}${event.camera.slice(1)} · ${clock(at)}${who ? ` · ${who}` : ''}`,
        seconds: video
          ? Math.min(VIDEO_MAX_SECONDS, Math.max(SHOW_SECONDS, Math.round(length) + 5))
          : SHOW_SECONDS,
        video,
      });
      return toolResult(
        'succeeded',
        `Affiché sur le miroir : passage de ${clock(at)} ${place}${who ? `, ${who} reconnu` : ''}${video ? ', en vidéo' : ''}.`,
        {
          result: {
            heure: clock(at),
            camera: event.camera,
            objet:
              event.label === 'car'
                ? 'voiture'
                : event.label === 'person'
                  ? 'personne'
                  : event.label,
            qui: who || null,
            video,
          },
        },
      );
    } catch (error) {
      if (signal.aborted) return toolResult('cancelled', 'Recherche annulée.');
      return fail(`Frigate est indisponible (${String(error).slice(0, 80)}).`, 'unavailable');
    }
  }

  private async events(
    filters: Record<string, string | number>,
    signal: AbortSignal,
  ): Promise<FrigateEvent[]> {
    const query = new URLSearchParams({ limit: '30', has_snapshot: '1' });
    for (const [key, value] of Object.entries(filters)) query.set(key, String(value));
    const value = await this.deps.fetchJson(`${this.deps.url}/api/events?${query}`, signal);
    return Array.isArray(value) ? (value as FrigateEvent[]) : [];
  }

  private async find(args: ShowArgs, signal: AbortSignal): Promise<FrigateEvent | null> {
    const now = this.now();
    const { after, before } = window(args.jour, now);
    const range = { after: Math.floor(after / 1000), before: Math.ceil(before / 1000) };
    if (args.sujet === 'livreur' && !args.heure) {
      // Le dernier colis repéré par le service des colis, s'il est dans la fenêtre.
      const parcel = this.deps
        .parcels()
        .filter((item) => item.at >= after && item.at <= before)
        .at(-1);
      if (parcel) {
        const [event] = await this.events(
          { ...range, camera: 'portail', label: 'person' },
          signal,
        ).then((events) => events.filter((event) => event.id === parcel.id));
        if (event) return event;
      }
    }
    if (args.sujet === 'sonnette' && !args.heure) {
      const ring = this.deps
        .rings()
        .filter((item) => item.at >= after && item.at <= before)
        .at(-1);
      const camera = args.camera ?? (ring?.camera.includes('fibaro') ? 'portillon' : 'portail');
      const events = await this.events({ ...range, camera, label: 'person' }, signal);
      if (ring) {
        const at = ring.at / 1000;
        const near = events.filter(
          (event) => event.start_time <= at + 60 && (event.end_time ?? at) >= at - 120,
        );
        if (near.length) return choose(near, null, now);
      }
      return choose(events, null, now);
    }
    if (args.sujet === 'livreur') {
      // Les passages que la classification « livreur » de Frigate a reconnus ; à défaut, les
      // personnes au portail que Frigate n'a pas reconnues (jamais un membre de la famille,
      // reconnu à son visage : le 16/12, « le livreur d'hier » montrait Eric allant à sa voiture).
      const events = await this.events(
        { ...range, camera: args.camera ?? 'portail', label: 'person' },
        signal,
      );
      const delivery = events.filter((event) => /^livreur/i.test(subLabel(event)));
      const strangers = events.filter((event) => !subLabel(event));
      return choose(delivery.length ? delivery : strangers, args.heure, now);
    }
    const filters: Record<string, string | number> = { ...range };
    if (args.camera) filters.camera = args.camera;
    if (args.objet) filters.label = LABELS[args.objet];
    // Les prénoms appris par Frigate commencent par une majuscule (« Kessou »).
    if (args.qui) {
      const name = args.qui.trim();
      filters.sub_label = name.charAt(0).toUpperCase() + name.slice(1);
    }
    return choose(await this.events(filters, signal), args.heure, now);
  }
}

function fail(summary: string, code: string): ToolResult {
  return toolResult('failed', summary, {
    error: { code, message: summary, retryable: code === 'unavailable' },
  });
}
