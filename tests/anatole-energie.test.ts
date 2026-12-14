import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import addon, { type EnergieConfig, type EnergieData } from '../addons/energie/index.js';
import {
  checkEnergie,
  EnergieMemory,
  energieAnnouncements,
  localClock,
  type EnergieEvent,
} from '../server/anatole-energie.js';

const config: EnergieConfig = {
  ...(addon.configDefaults as EnergieConfig),
  morningAdvice: 'tu peux lancer la piscine',
};
const data = (overrides: Partial<EnergieData> = {}): EnergieData => ({
  soc: 60,
  capacityKwh: 23.04,
  reserve: 10,
  batteryW: 0,
  solarW: 0,
  houseW: 500,
  gridW: 0,
  missing: [],
  ...overrides,
});
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
};
const none = new Set<EnergieEvent>();
const events = (list: { event: EnergieEvent }[]) => list.map((item) => item.event);

test('énergie (annonces) : le matin, niveau, puis conseil si les batteries sont hautes', () => {
  assert.deepEqual(energieAnnouncements(data(), config, at('08:59'), none), []);
  assert.deepEqual(energieAnnouncements(data({ soc: 62 }), config, at('09:00'), none), [
    { event: 'matin', text: 'Bonjour ! Les batteries sont à 62 %.' },
  ]);
  assert.deepEqual(
    energieAnnouncements(data({ soc: 85, solarW: 1200 }), config, at('09:05'), none),
    [
      {
        event: 'matin',
        text: 'Bonjour ! Les batteries sont à 85 % et le solaire produit déjà 1,2 kW. Elles sont bien chargées : tu peux lancer la piscine.',
      },
    ],
  );
  // Redémarré à midi : plus de « point du matin ».
  assert.deepEqual(energieAnnouncements(data(), config, at('12:00'), none), []);
  // Déjà fait : rien.
  assert.deepEqual(energieAnnouncements(data(), config, at('09:01'), new Set(['matin'])), []);
});

test('énergie (annonces) : batteries pleines, une fois, au seuil réglé', () => {
  assert.deepEqual(
    events(energieAnnouncements(data({ soc: 94.4 }), config, at('13:00'), none)),
    [],
  );
  assert.deepEqual(energieAnnouncements(data({ soc: 95 }), config, at('13:00'), none), [
    { event: 'pleines', text: 'Les batteries sont pleines, à 95 %.' },
  ]);
  assert.deepEqual(
    energieAnnouncements(data({ soc: 99 }), config, at('14:00'), new Set(['pleines'])),
    [],
  );
  assert.deepEqual(
    events(
      energieAnnouncements(data({ soc: 91 }), { ...config, fullLevel: 90 }, at('14:00'), none),
    ),
    ['pleines'],
  );
});

test('énergie (annonces) : le soir, alerte seulement si les batteries seront vides avant 22 h 30', () => {
  // 30 % de 23,04 kWh, réserve 10 % : 4,6 kWh utiles ; 2 kW de décharge : vides vers 21 h 18.
  assert.deepEqual(
    energieAnnouncements(data({ soc: 30, batteryW: -2000 }), config, at('19:00'), none),
    [
      {
        event: 'soir',
        text: 'Attention : au rythme actuel, les batteries seront vides vers 21 h 18, avant les heures creuses de 22 h 30. Évite les gros appareils d’ici là.',
      },
    ],
  );
  // Assez pour tenir : rien.
  assert.deepEqual(
    energieAnnouncements(data({ soc: 60, batteryW: -1000 }), config, at('19:00'), none),
    [],
  );
  // Déjà à la réserve, même au repos (les batteries ne se déchargent plus) : une alerte.
  assert.match(
    energieAnnouncements(data({ soc: 10, batteryW: 0 }), config, at('19:00'), none)[0]!.text,
    /déjà à leur réserve de 10 %/u,
  );
  assert.match(
    energieAnnouncements(data({ soc: 10, batteryW: -800 }), config, at('19:30'), none)[0]!.text,
    /déjà à leur réserve de 10 %/u,
  );
  // Avant l'heure du soir, ou batteries au repos : rien.
  assert.deepEqual(
    energieAnnouncements(data({ soc: 30, batteryW: -2000 }), config, at('18:59'), none),
    [],
  );
  assert.deepEqual(
    energieAnnouncements(data({ soc: 30, batteryW: 0 }), config, at('19:00'), none),
    [],
  );
  // Sans puissance des batteries : ce que le solaire ne couvre pas.
  assert.deepEqual(
    events(
      energieAnnouncements(
        data({ soc: 30, batteryW: null, houseW: 2500, solarW: 500 }),
        config,
        at('19:00'),
        none,
      ),
    ),
    ['soir'],
  );
  // Capacité inconnue : pas d'estimation.
  assert.deepEqual(
    energieAnnouncements(
      data({ soc: 30, batteryW: -2000, capacityKwh: null }),
      config,
      at('19:00'),
      none,
    ),
    [],
  );
});

test('énergie (annonces) : silence de 22 h à 7 h, et annonces désactivables', () => {
  assert.deepEqual(energieAnnouncements(data({ soc: 98 }), config, at('22:00'), none), []);
  assert.deepEqual(energieAnnouncements(data({ soc: 98 }), config, at('06:59'), none), []);
  assert.deepEqual(events(energieAnnouncements(data({ soc: 98 }), config, at('07:00'), none)), [
    'pleines',
  ]);
  assert.deepEqual(
    energieAnnouncements(data({ soc: 98 }), { ...config, announcements: false }, at('13:00'), none),
    [],
  );
});

test('énergie (annonces) : une seule fois par jour, même après un redémarrage', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'anatole-energie-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'memoire.json');
  const said: string[] = [];
  let now = Date.parse('2026-12-15T08:00:00Z'); // 9 h à Paris
  const deps = {
    read: async () => ({ data: data({ soc: 96 }), config }),
    announce: (text: string) => said.push(text),
    log: () => {},
    timeZone: 'Europe/Paris',
    memoryPath: path,
    now: () => now,
  };
  const signal = new AbortController().signal;
  assert.deepEqual(await checkEnergie(deps, new EnergieMemory(path), signal), ['matin', 'pleines']);
  // Redémarrage : la mémoire est relue, rien n'est répété.
  assert.deepEqual(await checkEnergie(deps, new EnergieMemory(path), signal), []);
  assert.equal(said.length, 2);
  // Le lendemain, tout recommence.
  now += 24 * 3_600_000;
  assert.deepEqual(await checkEnergie(deps, new EnergieMemory(path), signal), ['matin', 'pleines']);
  // Pas de source « energie » : rien.
  assert.deepEqual(
    await checkEnergie({ ...deps, read: async () => null }, new EnergieMemory(null), signal),
    [],
  );
});

test('énergie (annonces) : heure locale du foyer', () => {
  assert.deepEqual(localClock(Date.parse('2026-12-15T21:30:00Z'), 'Europe/Paris'), {
    minutes: 22 * 60 + 30,
    day: '2026-12-15',
  });
  assert.deepEqual(
    localClock(Date.parse('2026-12-15T23:30:00Z'), 'Europe/Paris').day,
    '2026-12-16',
  );
});
