import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AnatoleFrigate,
  choose,
  window,
  type FrigateEvent,
  type ShownEvent,
} from '../server/anatole-frigate.js';

// Le 15/12/2026 à 18 h, heure de la machine de test.
const NOW = new Date(2026, 11, 15, 18, 0, 0).getTime();
const at = (h: number, m: number, day = 15) => new Date(2026, 11, day, h, m).getTime() / 1000;

function event(
  id: string,
  camera: string,
  label: string,
  start: number,
  sub: string | null = null,
): FrigateEvent {
  return {
    id,
    camera,
    label,
    sub_label: sub ? [sub, 0.9] : null,
    start_time: start,
    end_time: start + 12,
    has_clip: true,
    has_snapshot: true,
  };
}

const passages = [
  event('1797347704.412994-livre1', 'portail', 'person', at(16, 15), 'Livreur – colis'),
  event('1797359512.868787-eric01', 'portail', 'person', at(17, 31), 'Eric'),
  event('1797340000.000000-matin1', 'portail', 'person', at(9, 4)),
  event('1797341000.000000-kessou', 'portillon', 'car', at(9, 20), 'Kessou'),
  event('1797300000.000000-hier01', 'portail', 'person', at(20, 0, 14)),
];

function fixture(
  options: {
    parcels?: { id: string; at: number }[];
    rings?: { camera: string; at: number }[];
  } = {},
) {
  const shown: ShownEvent[] = [];
  const urls: string[] = [];
  const frigate = new AnatoleFrigate({
    url: 'http://frigate',
    cameras: ['portail', 'portillon', 'parking'],
    now: () => NOW,
    fetchJson: async (url) => {
      urls.push(url);
      const query = new URL(url).searchParams;
      return passages.filter(
        (item) =>
          (!query.get('camera') || item.camera === query.get('camera')) &&
          (!query.get('label') || item.label === query.get('label')) &&
          (!query.get('sub_label') ||
            (item.sub_label as unknown[] | null)?.[0] === query.get('sub_label')) &&
          item.start_time >= Number(query.get('after')) &&
          item.start_time <= Number(query.get('before')),
      );
    },
    show: (item) => shown.push(item),
    parcels: () => options.parcels ?? [],
    rings: () => options.rings ?? [],
  });
  return { frigate, shown, urls };
}

const ask = (extra: Record<string, unknown> = {}) => ({
  sujet: 'passage',
  camera: null,
  objet: null,
  qui: null,
  heure: null,
  jour: null,
  video: false,
  ...extra,
});
const signal = () => new AbortController().signal;

test('caméras : réservé aux personnes reconnues', async () => {
  const f = fixture();
  assert.deepEqual(f.frigate.tools(false), []);
  assert.equal(f.frigate.tools(true)[0]?.name, 'cameras__montrer');
  const refused = await f.frigate.run(ask(), signal(), false);
  assert.equal(refused.error?.code, 'forbidden');
  assert.deepEqual(f.shown, []);
});

test('caméras : le livreur, d’abord le colis repéré, sinon le dernier passage au portail', async () => {
  const f = fixture({ parcels: [{ id: '1797347704.412994-livre1', at: at(16, 15) * 1000 }] });
  const result = await f.frigate.run(ask({ sujet: 'livreur' }), signal());
  assert.equal(result.status, 'succeeded');
  assert.match(result.summary, /16 h 15 au portail/);
  assert.equal(f.shown[0]?.id, '1797347704.412994-livre1');
  assert.equal(f.shown[0]?.video, false);
  assert.equal(f.shown[0]?.seconds, 35);
  assert.match(f.shown[0]!.title, /^📦 Portail · 16 h 15$/);
  // L'image n'est jamais dans le résultat donné au modèle.
  assert.ok(!/api|jpg|gif|mp4/.test(JSON.stringify(result.result)));
});

test('caméras : prénom, heure dite, jour, et vidéo à la demande', async () => {
  const f = fixture();
  let result = await f.frigate.run(ask({ qui: 'kessou', objet: 'voiture' }), signal());
  assert.equal(f.shown.at(-1)?.id, '1797341000.000000-kessou');
  assert.match(result.summary, /Kessou reconnu/);
  assert.ok(f.urls.at(-1)!.includes('sub_label=Kessou'));
  result = await f.frigate.run(ask({ camera: 'portail', heure: '09:10' }), signal());
  assert.equal(f.shown.at(-1)?.id, '1797340000.000000-matin1');
  result = await f.frigate.run(ask({ camera: 'portail', jour: 'hier', video: true }), signal());
  assert.equal(f.shown.at(-1)?.id, '1797300000.000000-hier01');
  assert.equal(f.shown.at(-1)?.video, true);
  assert.match(result.summary, /en vidéo/);
});

test('caméras : qui a sonné, au plus près de la sonnerie', async () => {
  const f = fixture({ rings: [{ camera: 'camera.portail', at: at(9, 5) * 1000 }] });
  await f.frigate.run(ask({ sujet: 'sonnette' }), signal());
  assert.equal(f.shown[0]?.id, '1797340000.000000-matin1');
});

test('caméras : rien de filmé, demande invalide, Frigate indisponible', async () => {
  const f = fixture();
  assert.equal((await f.frigate.run(ask({ camera: 'parking' }), signal())).status, 'empty');
  assert.equal(
    (await f.frigate.run(ask({ camera: 'salon' }), signal())).error?.code,
    'invalid_params',
  );
  assert.equal(
    (await f.frigate.run(ask({ heure: '25:00' }), signal())).error?.code,
    'invalid_params',
  );
  const down = new AnatoleFrigate({
    url: 'http://frigate',
    cameras: ['portail'],
    fetchJson: async () => {
      throw new Error('ECONNREFUSED');
    },
    show: () => assert.fail('rien à montrer'),
    parcels: () => [],
    rings: () => [],
  });
  assert.equal((await down.run(ask(), signal())).error?.code, 'unavailable');
  assert.deepEqual(f.shown, []);
});

test('caméras : fenêtre du jour et choix du passage', () => {
  assert.deepEqual(window('hier', NOW), {
    after: new Date(2026, 11, 14).getTime(),
    before: new Date(2026, 11, 15).getTime(),
  });
  assert.equal(window(null, NOW).after, NOW - 86_400_000);
  assert.equal(choose([passages[0]!, passages[2]!], null, NOW)?.id, '1797347704.412994-livre1');
  assert.equal(choose([passages[0]!, passages[2]!], '10:00', NOW)?.id, '1797340000.000000-matin1');
  assert.equal(choose([], null, NOW), null);
});

test('caméras : « le livreur » = classification Frigate, jamais un membre de la famille', async () => {
  const f = fixture();
  // Sans colis mémorisé : Eric est passé après le livreur, mais il est reconnu à son visage.
  const result = await f.frigate.run(ask({ sujet: 'livreur', jour: 'aujourd_hui' }), signal());
  assert.equal(f.shown[0]?.id, '1797347704.412994-livre1');
  assert.doesNotMatch(result.summary, /reconnu/);
  assert.match(f.shown[0]!.title, /^📦 Portail · 16 h 15$/);
  // Avec une heure dite, le livreur le plus proche.
  await f.frigate.run(ask({ sujet: 'livreur', heure: '16:00' }), signal());
  assert.equal(f.shown[1]?.id, '1797347704.412994-livre1');
});

test('caméras : une ligne au journal par recherche, sans image', async () => {
  const lines: Record<string, unknown>[] = [];
  const frigate = new AnatoleFrigate({
    url: 'http://frigate',
    cameras: ['portail'],
    now: () => NOW,
    fetchJson: async () => passages.filter((item) => item.camera === 'portail'),
    show: () => {},
    parcels: () => [],
    rings: () => [],
    log: (_event, details) => lines.push(details),
  });
  await frigate.run(ask({ sujet: 'livreur', heure: '16:30' }), signal());
  assert.equal(lines[0]?.sujet, 'livreur');
  assert.equal(lines[0]?.heure, '16:30');
  assert.equal(lines[0]?.trouve, 'portail 16 h 15 (Livreur – colis)');
  assert.ok(!/jpg|gif|mp4/.test(JSON.stringify(lines)));
});
