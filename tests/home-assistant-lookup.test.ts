import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { HomeAssistant } from '../server/home-assistant.js';
import { HomeAssistantRepository } from '../server/home-assistant-store.js';
import { openDatabase } from '../server/storage.js';
import { createHttpClient } from '../server/addons/http.js';
import { fakeHomeAssistant, haState } from './helpers/home-assistant.js';

// Anatole : recherche en lecture seule dans tout Home Assistant (CORNELIUS_HA_LOOKUP=1).
const sensor = (id: string, state: string, attributes: Record<string, unknown>) =>
  ({ ...haState(id, state), attributes }) as unknown as ReturnType<typeof haState>;

test('recherche Home Assistant : désactivée par défaut, puis lecture seule hors de la liste cochée', async (t) => {
  const fake = await fakeHomeAssistant();
  const db = openDatabase(':memory:');
  const home = new HomeAssistant(new HomeAssistantRepository(db), createHttpClient());
  const previous = process.env.CORNELIUS_HA_LOOKUP;
  t.after(async () => {
    if (previous === undefined) delete process.env.CORNELIUS_HA_LOOKUP;
    else process.env.CORNELIUS_HA_LOOKUP = previous;
    home.dispose();
    db.close();
    await fake.close();
  });
  await home.configure({ url: fake.url, token: fake.token, revision: 0 });
  for (const state of [
    sensor('sensor.salle_d_eau_temperature', '21.4', {
      friendly_name: 'Température salle d’eau',
      unit_of_measurement: '°C',
      device_class: 'temperature',
    }),
    sensor('sensor.hyper_2000_milieu_electric_level', '64', {
      friendly_name: 'Hyper 2000 milieu Niveau batterie',
      unit_of_measurement: '%',
    }),
    sensor('sensor.cave_temperature', 'unavailable', { friendly_name: 'Température cave' }),
  ]) {
    fake.states.set(state.entity_id, state);
    fake.emit(state);
  }
  for (let i = 0; i < 100 && home.view().entities.length < 9; i++) await delay(20);
  home.select({ selected: ['light.salon'], revision: home.view().revision });
  home.setAccess({ enabled: true, revision: home.view().revision });

  delete process.env.CORNELIUS_HA_LOOKUP;
  assert.deepEqual(
    home.tools().map((tool) => tool.name),
    ['home_assistant__control'],
  );
  const refused = await home.run(
    { query: 'température' },
    new AbortController().signal,
    'home_assistant__lookup',
  );
  assert.equal(refused.error?.code, 'forbidden');

  process.env.CORNELIUS_HA_LOOKUP = '1';
  assert.deepEqual(
    home.tools().map((tool) => tool.name),
    ['home_assistant__control', 'home_assistant__lookup'],
  );
  assert.ok(home.handles('home_assistant__lookup'));
  const run = (query: string) =>
    home.run({ query }, new AbortController().signal, 'home_assistant__lookup');
  type Matches = { matches: { id: string; state: string; unit: string | null }[] };

  // Accents, apostrophe et petits mots ignorés ; une entité indisponible passe après.
  const water = (await run('Quelle est la température de la salle d’eau ?')).result as Matches;
  assert.equal(water.matches[0]?.id, 'sensor.salle_d_eau_temperature');
  assert.equal(water.matches[0]?.state, '21.4');
  assert.equal(water.matches[0]?.unit, '°C');
  const temps = (await run('temperatures')).result as Matches;
  assert.deepEqual(
    temps.matches.map((m) => m.id),
    ['sensor.salle_d_eau_temperature', 'sensor.cave_temperature'],
  );
  const battery = (await run('hyper 2000 milieu batterie')).result as Matches;
  assert.equal(battery.matches[0]?.id, 'sensor.hyper_2000_milieu_electric_level');
  // Identifiant exact.
  const exact = (await run('sensor.cave_temperature')).result as Matches;
  assert.equal(exact.matches[0]?.id, 'sensor.cave_temperature');
  // Rien de trouvé : réussite avec une liste vide, pour que l’assistant le dise.
  const none = await run('piscine chlore');
  assert.equal(none.status, 'succeeded');
  assert.deepEqual((none.result as Matches).matches, []);
  // Requête invalide.
  assert.equal((await run('a')).error?.code, 'invalid_params');
  // Rien n’est commandé : aucune requête de service n’est partie vers Home Assistant.
  assert.equal(fake.calls.length, 0);
});

test('recherche Home Assistant : questions dites à l’oral et synonymes', async (t) => {
  const fake = await fakeHomeAssistant();
  const db = openDatabase(':memory:');
  const home = new HomeAssistant(new HomeAssistantRepository(db), createHttpClient());
  const previous = process.env.CORNELIUS_HA_LOOKUP;
  t.after(async () => {
    if (previous === undefined) delete process.env.CORNELIUS_HA_LOOKUP;
    else process.env.CORNELIUS_HA_LOOKUP = previous;
    home.dispose();
    db.close();
    await fake.close();
  });
  await home.configure({ url: fake.url, token: fake.token, revision: 0 });
  for (const state of [
    sensor('switch.cumulus_200_litres', 'on', { friendly_name: 'Cumulus 200 L' }),
    sensor('sensor.cumulus_200_l_puissance', '2200', {
      friendly_name: 'Cumulus 200 L puissance',
      unit_of_measurement: 'W',
    }),
  ]) {
    fake.states.set(state.entity_id, state);
    fake.emit(state);
  }
  for (let i = 0; i < 100 && home.view().entities.length < 8; i++) await delay(20);
  home.select({ selected: ['light.salon'], revision: home.view().revision });
  home.setAccess({ enabled: true, revision: home.view().revision });
  process.env.CORNELIUS_HA_LOOKUP = '1';
  type Matches = { matches: { id: string }[] };
  const ids = async (query: string) =>
    (
      (await home.run({ query }, new AbortController().signal, 'home_assistant__lookup'))
        .result as Matches
    ).matches.map((m) => m.id);
  assert.ok((await ids('Quel est l’état du cumulus ?')).includes('switch.cumulus_200_litres'));
  assert.ok((await ids('chauffe-eau')).includes('switch.cumulus_200_litres'));
  assert.equal((await ids('puissance du cumulus maintenant'))[0], 'sensor.cumulus_200_l_puissance');
});
