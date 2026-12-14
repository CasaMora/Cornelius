/**
 * Module Énergie : batteries, solaire et consommation de la maison, lus dans Home Assistant.
 *
 * Générique : n'importe quelle batterie, onduleur ou compteur remonté dans Home Assistant. Les
 * capteurs se choisissent dans les réglages de la source ; rien n'est deviné. Lecture seule :
 * le module ne lit que `GET /api/states/<capteur>`, avec un jeton d'accès longue durée.
 *
 * - Charge des batteries : moyenne pondérée par la capacité de chacune (moyenne simple sans
 *   capacité) ; un capteur indisponible est écarté et signalé.
 * - Puissances ramenées en watts (W, kW ou MW), additionnées par rôle ; la puissance des
 *   batteries est positive en charge, quel que soit le sens du capteur.
 * - Outil vocal `energie__read` (« où en sont les batteries ? »), carte, et affichage permanent
 *   discret sur le miroir (masquable : option « Afficher en permanence » de la source).
 * - Les réglages des annonces (matin, batteries pleines, soir) sont lus par l'hôte qui sait
 *   faire des annonces ; le module, lui, ne lance aucune boucle.
 */
import {
  AddonCollectError,
  type AddonCollectContext,
  type AddonDefinition,
  type AddonPresentation,
  type CardIcon,
  type ModuleSnapshot,
} from '#cornelius/addons';
import configSchema from './config.schema.json' with { type: 'json' };
import dataSchema from './data.schema.json' with { type: 'json' };

export type EnergieConfig = {
  homeAssistantUrl: string;
  batteries: { entity: string; capacityKwh: number | null }[];
  batteryPower: string[];
  batteryPowerSign: 'charge' | 'discharge';
  solar: string[];
  house: string | null;
  grid: string | null;
  reserve: number;
  morningTime: string;
  highLevel: number;
  morningAdvice: string;
  fullLevel: number;
  eveningTime: string;
  offPeakStart: string;
  quietStart: string;
  quietEnd: string;
  announcements: boolean;
};

export type EnergieData = {
  /** Charge des batteries, en %. */
  soc: number;
  /** Capacité totale connue, en kWh ; null si une batterie lue n'a pas de capacité. */
  capacityKwh: number | null;
  reserve: number;
  /** Positive en charge, négative en décharge ; null sans capteur lisible. */
  batteryW: number | null;
  solarW: number | null;
  houseW: number | null;
  /** Positive quand la maison tire sur le réseau, négative quand elle injecte. */
  gridW: number | null;
  /** Capteurs indisponibles ou illisibles, écartés du calcul. */
  missing: string[];
};

interface HaState {
  entity_id?: unknown;
  state?: unknown;
  last_updated?: unknown;
  attributes?: { unit_of_measurement?: unknown };
}

type Reading = { value: number; unit: string; updatedAt: number | null } | null;

/** Watts d'une puissance lue, ou null si l'unité n'en est pas une. */
export function toWatts(value: number, unit: string): number | null {
  const u = unit.trim();
  if (u === 'W' || u === '') return value;
  if (u === 'kW') return value * 1000;
  if (u === 'MW') return value * 1_000_000;
  return null;
}

/** « 850 W », « 1,2 kW » : la valeur absolue, arrondie pour l'oral et l'écran. */
export function formatPower(watts: number): string {
  const w = Math.abs(watts);
  if (w < 1000) return `${Math.round(w / 10) * 10} W`;
  return `${(Math.round(w / 100) / 10).toLocaleString('fr-FR')} kW`;
}

/** Sous 50 W, la batterie est considérée au repos (bruit des capteurs). */
const IDLE_W = 50;

export function batteryTrend(batteryW: number | null): 'charge' | 'discharge' | 'idle' | null {
  if (batteryW === null) return null;
  if (batteryW > IDLE_W) return 'charge';
  if (batteryW < -IDLE_W) return 'discharge';
  return 'idle';
}

/** Énergie utilisable au-dessus de la réserve, en kWh ; null sans capacité connue. */
export function usableKwh(data: EnergieData): number | null {
  if (data.capacityKwh === null) return null;
  return Math.max(0, ((data.soc - data.reserve) / 100) * data.capacityKwh);
}

/**
 * Calcul pur à partir des valeurs lues (null : capteur indisponible) : séparé de la collecte
 * pour être testé sans réseau, et réutilisé par l'hôte des annonces.
 */
export function computeEnergie(
  config: EnergieConfig,
  read: (entity: string) => Reading,
): { data: EnergieData; observedAt: number | null } {
  const missing: string[] = [];
  let observedAt: number | null = null;
  const take = (entity: string): Reading => {
    const reading = read(entity);
    if (!reading) missing.push(entity);
    else if (reading.updatedAt !== null) observedAt = Math.max(observedAt ?? 0, reading.updatedAt);
    return reading;
  };
  const power = (entity: string): number | null => {
    const reading = take(entity);
    if (!reading) return null;
    const watts = toWatts(reading.value, reading.unit);
    if (watts === null) missing.push(entity);
    return watts;
  };
  const sum = (entities: string[]): number | null => {
    const values = entities.map(power).filter((value): value is number => value !== null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };

  const levels = config.batteries
    .map((battery) => ({ battery, reading: take(battery.entity) }))
    .filter(
      (entry): entry is { battery: (typeof entry)['battery']; reading: NonNullable<Reading> } =>
        entry.reading !== null && entry.reading.value >= 0 && entry.reading.value <= 100,
    );
  if (!levels.length)
    throw new AddonCollectError(
      'unavailable',
      'Aucun capteur de charge des batteries n’est lisible dans Home Assistant.',
      true,
    );
  const weighted = levels.every((entry) => entry.battery.capacityKwh !== null);
  const capacityKwh = weighted
    ? levels.reduce((total, entry) => total + entry.battery.capacityKwh!, 0)
    : null;
  const soc = weighted
    ? levels.reduce((total, entry) => total + entry.reading.value * entry.battery.capacityKwh!, 0) /
      capacityKwh!
    : levels.reduce((total, entry) => total + entry.reading.value, 0) / levels.length;
  const rawBattery = sum(config.batteryPower);
  const round = (value: number | null) => (value === null ? null : Math.round(value));
  return {
    data: {
      soc: Math.round(soc * 10) / 10,
      capacityKwh: capacityKwh === null ? null : Math.round(capacityKwh * 100) / 100,
      reserve: config.reserve,
      batteryW: round(
        rawBattery === null
          ? null
          : config.batteryPowerSign === 'charge'
            ? rawBattery
            : -rawBattery,
      ),
      solarW: round(sum(config.solar)),
      houseW: round(config.house ? power(config.house) : null),
      gridW: round(config.grid ? power(config.grid) : null),
      missing: [...new Set(missing)],
    },
    observedAt,
  };
}

/** Phrase courte dite à l'oral et gardée comme résumé de la carte. */
export function spokenSummary(data: EnergieData): string {
  const parts = [`Batteries à ${Math.round(data.soc)} %`];
  const trend = batteryTrend(data.batteryW);
  if (trend === 'charge') parts[0] += `, en charge à ${formatPower(data.batteryW!)}`;
  else if (trend === 'discharge') parts[0] += `, en décharge à ${formatPower(data.batteryW!)}`;
  else if (trend === 'idle') parts[0] += ', au repos';
  if (data.solarW !== null)
    parts.push(
      data.solarW > IDLE_W
        ? `le solaire produit ${formatPower(data.solarW)}`
        : 'le solaire ne produit pas',
    );
  if (data.houseW !== null) parts.push(`la maison consomme ${formatPower(data.houseW)}`);
  let text = parts.join(', ') + '.';
  if (data.missing.length)
    text += ` ${data.missing.length} capteur${data.missing.length > 1 ? 's' : ''} indisponible${data.missing.length > 1 ? 's' : ''}.`;
  return text;
}

function trendLine(data: EnergieData): string | null {
  const trend = batteryTrend(data.batteryW);
  if (trend === 'charge') return `↑ En charge · ${formatPower(data.batteryW!)}`;
  if (trend === 'discharge') return `↓ En décharge · ${formatPower(data.batteryW!)}`;
  if (trend === 'idle') return '= Au repos';
  return null;
}

function present(snapshot: ModuleSnapshot<EnergieData>): AddonPresentation {
  const data = snapshot.data;
  if (!data) throw new Error('Aucun relevé à présenter.');
  const items: AddonPresentation['items'] = [];
  if (data.solarW !== null)
    items.push({ label: 'Solaire', value: formatPower(data.solarW), icon: 'sun' });
  if (data.houseW !== null) items.push({ label: 'Maison', value: formatPower(data.houseW) });
  if (data.gridW !== null)
    items.push({
      label: data.gridW < 0 ? 'Injecté sur le réseau' : 'Tiré du réseau',
      value: formatPower(data.gridW),
    });
  const usable = usableKwh(data);
  if (usable !== null)
    items.push({
      label: 'Énergie disponible',
      value: `${(Math.round(usable * 10) / 10).toLocaleString('fr-FR')} kWh`,
    });
  const stale = snapshot.status === 'stale' ? 'Dernier relevé connu : ' : '';
  return {
    title: 'Énergie',
    primaryValue: `${Math.round(data.soc)} %`,
    subtitle: trendLine(data),
    description: data.missing.length
      ? `Indisponible${data.missing.length > 1 ? 's' : ''} : ${data.missing.join(', ')}`.slice(
          0,
          500,
        )
      : null,
    items: items.slice(0, 5),
    summary: (stale + spokenSummary(data)).slice(0, 500),
    sources: ['energie'],
  };
}

async function readState(
  context: AddonCollectContext<EnergieConfig>,
  base: string,
  token: string,
  entity: string,
): Promise<Reading> {
  const response = await context.http.fetch({
    url: `${base}/api/states/${encodeURIComponent(entity)}`,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: context.signal,
    timeoutMs: 4000,
    maxBytes: 64 * 1024,
  });
  if (response.status === 401 || response.status === 403)
    throw new AddonCollectError('auth', 'Home Assistant refuse le jeton d’accès.');
  if (response.status === 404) return null;
  if (response.status !== 200)
    throw new AddonCollectError('upstream', `Home Assistant répond ${response.status}.`, true);
  let body: HaState;
  try {
    body = response.json() as HaState;
  } catch {
    throw new AddonCollectError('malformed', 'Réponse de Home Assistant illisible.');
  }
  const value = Number(body.state);
  if (typeof body.state !== 'string' || !Number.isFinite(value)) return null;
  const unit =
    typeof body.attributes?.unit_of_measurement === 'string'
      ? body.attributes.unit_of_measurement
      : '';
  const updated = typeof body.last_updated === 'string' ? Date.parse(body.last_updated) : NaN;
  return { value, unit, updatedAt: Number.isFinite(updated) ? updated : null };
}

const addon: AddonDefinition<EnergieConfig, EnergieData> = {
  id: 'energie',
  apiVersion: 1,
  version: '1.0.0',
  minCoreVersion: '0.4.0',
  sourceLabel: 'Home Assistant',
  display: {
    name: 'Énergie',
    description:
      'Charge des batteries, production solaire et consommation de la maison, lues dans Home Assistant.',
    icon: 'zap',
    group: 'home',
    keywords: ['batteries', 'solaire', 'énergie', 'charge', 'panneaux', 'consommation'],
    example: { label: 'Énergie de la maison', ref: 'maison' },
    spoken: { head: 'l’énergie', repeats: ['energie'] },
  },
  secrets: [
    {
      name: 'homeAssistantToken',
      env: 'ENERGIE_HA_TOKEN',
      label: 'un jeton d’accès longue durée de Home Assistant',
      note: 'lecture seule suffit',
    },
  ],
  configVersion: 1,
  configSchema,
  configDefaults: {
    homeAssistantUrl: 'http://homeassistant.local:8123',
    batteries: [{ entity: 'sensor.batterie_niveau', capacityKwh: null }],
    batteryPower: [],
    batteryPowerSign: 'charge',
    solar: [],
    house: null,
    grid: null,
    reserve: 10,
    morningTime: '09:00',
    highLevel: 80,
    morningAdvice: 'tu peux lancer les gros appareils',
    fullLevel: 95,
    eveningTime: '19:00',
    offPeakStart: '22:30',
    quietStart: '22:00',
    quietEnd: '07:00',
    announcements: true,
  },
  dataVersion: 1,
  dataSchema,
  freshMs: 30_000,
  tools: [
    {
      name: 'read',
      description:
        'Lire la charge des batteries de la maison, leur sens (charge ou décharge), la production solaire et la consommation, dans Home Assistant, et afficher la carte Énergie. ' +
        'Utiliser pour « où en sont les batteries ? », « les batteries sont chargées ? », « combien produit le solaire ? ». ' +
        'Répondre en une phrase avec le résumé, sans détailler les capteurs.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceRef'],
        properties: { instanceRef: { type: ['string', 'null'] } },
      },
    },
  ],
  async collect(context) {
    const token = context.secret('homeAssistantToken');
    if (!token)
      throw new AddonCollectError(
        'config_invalid',
        'Jeton de Home Assistant manquant (ENERGIE_HA_TOKEN).',
      );
    const base = context.config.homeAssistantUrl.trim().replace(/\/+$/u, '');
    const entities = [
      ...context.config.batteries.map((battery) => battery.entity),
      ...context.config.batteryPower,
      ...context.config.solar,
      ...(context.config.house ? [context.config.house] : []),
      ...(context.config.grid ? [context.config.grid] : []),
    ];
    const unique = [...new Set(entities)];
    const readings = new Map<string, Reading>();
    await Promise.all(
      unique.map(async (entity) => {
        readings.set(entity, await readState(context, base, token, entity));
      }),
    );
    const { data, observedAt } = computeEnergie(
      context.config,
      (entity) => readings.get(entity) ?? null,
    );
    return {
      data,
      source: { provider: 'home-assistant', sourceId: 'energie' },
      ...(observedAt !== null && observedAt <= context.now() ? { observedAt } : {}),
    };
  },
  present: (snapshot) => present(snapshot),
  ambient: {
    present(snapshot) {
      const data = snapshot.data;
      if (!data) throw new Error('Aucun relevé à afficher.');
      const items: { label: string; value: string; icon?: CardIcon }[] = [];
      if (data.solarW !== null)
        items.push({ label: 'Solaire', value: formatPower(data.solarW), icon: 'sun' });
      if (data.houseW !== null) items.push({ label: 'Maison', value: formatPower(data.houseW) });
      return {
        layout: 'metric',
        title: 'Batteries',
        value: `${Math.round(data.soc)} %`,
        subtitle: trendLine(data),
        items,
        showCollectedAt: false,
      };
    },
  },
};

export default addon;
