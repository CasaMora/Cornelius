import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestModule } from '#cornelius/testing';
import addon, {
  computeEnergie,
  formatPower,
  spokenSummary,
  toWatts,
  type EnergieConfig,
} from './index.js';

const state = (value: string | number, unit: string) => ({
  state: String(value),
  last_updated: '2026-10-20T07:59:30Z',
  attributes: { unit_of_measurement: unit },
});

const config: Partial<EnergieConfig> = {
  homeAssistantUrl: 'http://ha.local:8123/',
  batteries: [
    { entity: 'sensor.batterie_a', capacityKwh: 5 },
    { entity: 'sensor.batterie_b', capacityKwh: 15 },
  ],
  batteryPower: ['sensor.batterie_puissance'],
  batteryPowerSign: 'charge',
  solar: ['sensor.onduleur_1', 'sensor.onduleur_2'],
  house: 'sensor.maison',
  grid: 'sensor.reseau',
};

const routes = {
  'sensor.batterie_a': state(40, '%'),
  'sensor.batterie_b': state(80, '%'),
  'sensor.batterie_puissance': state(1.2, 'kW'),
  'sensor.onduleur_1': state(1500, 'W'),
  'sensor.onduleur_2': state(0.9, 'kW'),
  'sensor.maison': state(850, 'W'),
  'sensor.reseau': state(-350, 'W'),
};

test('énergie : moyenne pondérée, puissances additionnées, phrase courte', async (t) => {
  const f = createTestModule(t, addon, {
    config,
    routes,
    secrets: { homeAssistantToken: 'jeton-test' },
  });
  const result = await f.read();
  assert.deepEqual(f.contract(result), []);
  assert.ok(result.ok);
  // (40 × 5 + 80 × 15) / 20 = 70 %
  assert.equal(result.snapshot.data!.soc, 70);
  assert.equal(result.snapshot.data!.capacityKwh, 20);
  assert.equal(result.snapshot.data!.batteryW, 1200);
  assert.equal(result.snapshot.data!.solarW, 2400);
  assert.equal(result.card.primaryValue, '70 %');
  assert.equal(result.card.subtitle, '↑ En charge · 1,2 kW');
  assert.equal(
    result.presentation.summary,
    'Batteries à 70 %, en charge à 1,2 kW, le solaire produit 2,4 kW, la maison consomme 850 W.',
  );
  // Lecture seule : uniquement des GET sur /api/states, avec le jeton, sans double barre.
  assert.ok(f.calls.every((call) => (call.method ?? 'GET') === 'GET'));
  assert.ok(
    f.calls.every((call) => call.url.startsWith('http://ha.local:8123/api/states/sensor.')),
  );
  assert.equal(f.calls[0]!.headers?.Authorization, 'Bearer jeton-test');
  assert.equal(f.calls.length, 7);
});

test('énergie : jauge du miroir, flèche de décharge, conforme au contrat', async (t) => {
  const f = createTestModule(t, addon, {
    config: { ...config, batteryPowerSign: 'discharge' },
    routes,
    secrets: { homeAssistantToken: 'jeton-test' },
  });
  assert.deepEqual(f.contract(await f.read()), []);
  const display = f.ambient();
  assert.equal(display.status, 'ready');
  assert.equal(display.content?.value, '70 %');
  assert.equal(display.content?.subtitle, '↓ En décharge · 1,2 kW');
  assert.equal(display.content?.showCollectedAt, false);
  assert.deepEqual(
    display.content?.items.map((item) => [item.label, item.value]),
    [
      ['Solaire', '2,4 kW'],
      ['Maison', '850 W'],
    ],
  );
});

test('énergie : capteur indisponible écarté et signalé, moyenne simple sans capacité', () => {
  const values: Record<string, { value: number; unit: string; updatedAt: null } | null> = {
    'sensor.a': { value: 50, unit: '%', updatedAt: null },
    'sensor.b': null,
    'sensor.c': { value: 90, unit: '%', updatedAt: null },
    'sensor.p': { value: 20, unit: 'W', updatedAt: null },
  };
  const { data } = computeEnergie(
    {
      ...(addon.configDefaults as EnergieConfig),
      batteries: [
        { entity: 'sensor.a', capacityKwh: null },
        { entity: 'sensor.b', capacityKwh: null },
        { entity: 'sensor.c', capacityKwh: null },
      ],
      batteryPower: ['sensor.p'],
      solar: [],
    },
    (entity) => values[entity] ?? null,
  );
  assert.equal(data.soc, 70);
  assert.equal(data.capacityKwh, null);
  assert.deepEqual(data.missing, ['sensor.b']);
  assert.equal(data.solarW, null);
  assert.equal(spokenSummary(data), 'Batteries à 70 %, au repos. 1 capteur indisponible.');
});

test('énergie : refus clairs (jeton absent ou refusé, aucune batterie lisible)', async (t) => {
  const missing = createTestModule(t, addon, { config, routes });
  const none = await missing.read();
  assert.equal(none.ok, false);
  assert.equal(none.ok === false && none.error.code, 'config_invalid');

  const refused = createTestModule(t, addon, {
    config,
    routes: { '/api/states/': { status: 401, body: '' } },
    secrets: { homeAssistantToken: 'faux' },
  });
  const auth = await refused.read();
  assert.equal(auth.ok === false && auth.error.code, 'auth');

  const unavailable = createTestModule(t, addon, {
    config,
    routes: { '/api/states/': { state: 'unavailable', attributes: {} } },
    secrets: { homeAssistantToken: 'jeton-test' },
  });
  const down = await unavailable.read();
  assert.equal(down.ok === false && down.error.code, 'unavailable');
});

test('énergie : unités et arrondis', () => {
  assert.equal(toWatts(1.5, 'kW'), 1500);
  assert.equal(toWatts(2, 'MW'), 2_000_000);
  assert.equal(toWatts(3, 'kWh'), null);
  assert.equal(formatPower(847), '850 W');
  assert.equal(formatPower(-1234), '1,2 kW');
  assert.equal(formatPower(12_340), '12,3 kW');
});
