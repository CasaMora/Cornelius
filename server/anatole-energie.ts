/**
 * Version perso « Anatole » : annonces de l'énergie, à partir du module « energie ».
 *
 * Chaque minute, le planificateur relit la source du module (avec son cache : pas plus d'une
 * lecture de Home Assistant toutes les 30 s) et décide s'il y a quelque chose à dire :
 * - le matin, à l'heure réglée : le niveau des batteries, et un conseil si elles sont hautes ;
 * - batteries pleines (seuil réglé), une fois dans la journée ;
 * - le soir, à partir de l'heure réglée : une alerte si, au rythme actuel, les batteries seront
 *   vides avant le début des heures creuses.
 * Une seule annonce par événement et par jour, rien pendant le silence (22 h – 7 h par défaut).
 * L'annonce passe par le système existant (anatole-announce.ts), qui attend la fin d'une
 * conversation et ne coupe jamais la parole. Tout se règle dans la source du module.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  batteryTrend,
  formatPower,
  usableKwh,
  type EnergieConfig,
  type EnergieData,
} from '../addons/energie/index.js';

export type EnergieEvent = 'matin' | 'pleines' | 'soir';

/** Fenêtre après l'heure du matin : redémarré à midi, Anatole ne dit pas « le point du matin ». */
const MORNING_WINDOW_MIN = 120;
/** En dessous, la décharge est trop faible pour annoncer une panne de batterie. */
const MIN_DRAIN_W = 100;

/** Minutes depuis minuit d'une heure « HH:MM ». */
export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
}

/** Heure et date locales du foyer. */
export function localClock(now: number, timeZone: string): { minutes: number; day: string } {
  const parts = new Intl.DateTimeFormat('fr-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return {
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    day: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

function inQuiet(minutes: number, start: number, end: number): boolean {
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** « 21 h 10 » à partir de minutes depuis minuit. */
function sayTime(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

/**
 * Décision pure : quelles annonces faire maintenant, compte tenu de celles déjà faites ce jour.
 * `minutes` : l'heure locale en minutes depuis minuit.
 */
export function energieAnnouncements(
  data: EnergieData,
  config: EnergieConfig,
  minutes: number,
  done: ReadonlySet<EnergieEvent>,
): { event: EnergieEvent; text: string }[] {
  if (!config.announcements) return [];
  if (inQuiet(minutes, minutesOf(config.quietStart), minutesOf(config.quietEnd))) return [];
  const soc = Math.round(data.soc);
  const out: { event: EnergieEvent; text: string }[] = [];

  const morning = minutesOf(config.morningTime);
  if (!done.has('matin') && minutes >= morning && minutes < morning + MORNING_WINDOW_MIN) {
    let text = `Bonjour ! Les batteries sont à ${soc} %`;
    if (data.solarW !== null && data.solarW > MIN_DRAIN_W)
      text += ` et le solaire produit déjà ${formatPower(data.solarW)}`;
    text += '.';
    if (soc >= config.highLevel) text += ` Elles sont bien chargées : ${config.morningAdvice}.`;
    out.push({ event: 'matin', text });
  }

  if (!done.has('pleines') && soc >= config.fullLevel)
    out.push({ event: 'pleines', text: `Les batteries sont pleines, à ${soc} %.` });

  const evening = minutesOf(config.eveningTime);
  const offPeak = minutesOf(config.offPeakStart);
  if (!done.has('soir') && minutes >= evening && minutes < offPeak) {
    const usable = usableKwh(data);
    // Ce que la maison prend aux batteries : leur décharge si on la connaît, sinon ce que le
    // solaire ne couvre pas.
    const drain =
      batteryTrend(data.batteryW) === 'discharge'
        ? -data.batteryW!
        : data.batteryW === null && data.houseW !== null
          ? Math.max(0, data.houseW - (data.solarW ?? 0))
          : 0;
    // Déjà à la réserve : les batteries se sont arrêtées (puissance nulle), mais la maison tire
    // sur le réseau en heures pleines : c'est le cas qui compte le plus.
    if (usable !== null && usable <= 0.05)
      out.push({
        event: 'soir',
        text: `Les batteries sont déjà à leur réserve de ${data.reserve} % : la maison tire sur le réseau jusqu’aux heures creuses de ${sayTime(offPeak)}.`,
      });
    else if (usable !== null && drain >= MIN_DRAIN_W) {
      const emptyAt = minutes + (usable / (drain / 1000)) * 60;
      if (emptyAt < offPeak)
        out.push({
          event: 'soir',
          text: `Attention : au rythme actuel, les batteries seront vides vers ${sayTime(emptyAt)}, avant les heures creuses de ${sayTime(offPeak)}. Évite les gros appareils d’ici là.`,
        });
    }
  }
  return out;
}

/** Annonces déjà faites ce jour, gardées dans un petit fichier (survit à un redémarrage). */
export class EnergieMemory {
  private day = '';
  private done = new Set<EnergieEvent>();
  constructor(private readonly path: string | null) {
    if (!path) return;
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as { day?: string; done?: string[] };
      this.day = saved.day ?? '';
      this.done = new Set((saved.done ?? []) as EnergieEvent[]);
    } catch {
      // Pas encore de fichier : rien n'a été annoncé.
    }
  }
  for(day: string): ReadonlySet<EnergieEvent> {
    if (day !== this.day) {
      this.day = day;
      this.done = new Set();
    }
    return this.done;
  }
  mark(day: string, event: EnergieEvent) {
    this.for(day);
    this.done.add(event);
    if (!this.path) return;
    try {
      writeFileSync(this.path, JSON.stringify({ day: this.day, done: [...this.done] }));
    } catch {
      // Écriture impossible : au pire, une annonce répétée après un redémarrage.
    }
  }
}

export interface EnergieSchedulerDeps {
  /** Relevé et réglages de la source « energie » du foyer, ou null s'il n'y en a pas. */
  read(signal: AbortSignal): Promise<{ data: EnergieData; config: EnergieConfig } | null>;
  announce(text: string): void;
  log: (level: 'info' | 'warn', event: string, details?: Record<string, unknown>) => void;
  timeZone: string;
  memoryPath: string | null;
  now?: () => number;
}

/** Une vérification ; rend les annonces faites (pour les tests et le journal). */
export async function checkEnergie(
  deps: EnergieSchedulerDeps,
  memory: EnergieMemory,
  signal: AbortSignal,
): Promise<EnergieEvent[]> {
  const read = await deps.read(signal);
  if (!read) return [];
  const { minutes, day } = localClock((deps.now ?? Date.now)(), deps.timeZone);
  const made: EnergieEvent[] = [];
  for (const { event, text } of energieAnnouncements(
    read.data,
    read.config,
    minutes,
    memory.for(day),
  )) {
    memory.mark(day, event);
    deps.announce(text);
    deps.log('info', 'Annonce de l’énergie', { event, soc: Math.round(read.data.soc) });
    made.push(event);
  }
  return made;
}

/** Lance la vérification chaque minute ; rend la fonction d'arrêt. */
export function startEnergieAnnouncements(deps: EnergieSchedulerDeps): () => void {
  const memory = new EnergieMemory(deps.memoryPath);
  let controller: AbortController | null = null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    controller = new AbortController();
    try {
      await checkEnergie(deps, memory, controller.signal);
    } catch (error) {
      deps.log('warn', 'Annonces de l’énergie : lecture impossible', {
        error: String(error).slice(0, 200),
      });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 60_000);
  const first = setTimeout(() => void tick(), 15_000);
  // Ne retient pas le processus (arrêt du serveur, tests).
  timer.unref();
  first.unref();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
    controller?.abort();
  };
}
