import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAnnouncement } from '../server/anatole-announce.js';

test('annonce Anatole : texte brut, sans visiteur', () => {
  assert.deepEqual(parseAnnouncement('  Bonjour  '), {
    text: 'Bonjour',
    source: 'home-assistant',
    visitor: null,
  });
});

test('annonce Anatole : caméra du visiteur, titre et durée bornée', () => {
  const item = parseAnnouncement(
    JSON.stringify({
      message: 'Quelqu’un sonne au portail.',
      source: 'sonnette',
      camera: 'camera.portail',
      titre: 'Portail',
      duree: 999,
    }),
  );
  assert.deepEqual(item?.visitor, { camera: 'camera.portail', title: 'Portail', seconds: 120 });
  assert.equal(
    parseAnnouncement(JSON.stringify({ message: 'x', camera: 'camera.portail' }))?.visitor?.seconds,
    45,
  );
});

test('annonce Anatole : une caméra mal formée est ignorée', () => {
  for (const camera of ['light.salon', 'camera.../../api/states', 'camera.Portail', 42])
    assert.equal(parseAnnouncement(JSON.stringify({ message: 'x', camera }))?.visitor, null);
});
