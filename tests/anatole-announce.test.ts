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
  assert.deepEqual(item?.visitor, {
    camera: 'camera.portail',
    title: 'Portail',
    seconds: 120,
    event: null,
  });
  assert.equal(
    parseAnnouncement(JSON.stringify({ message: 'x', camera: 'camera.portail' }))?.visitor?.seconds,
    45,
  );
});

test('annonce Anatole : une caméra mal formée est ignorée', () => {
  for (const camera of ['light.salon', 'camera.../../api/states', 'camera.Portail', 42])
    assert.equal(parseAnnouncement(JSON.stringify({ message: 'x', camera }))?.visitor, null);
});

test('annonce Anatole : un passage Frigate (colis) remplace le direct ; identifiant contrôlé', () => {
  const item = parseAnnouncement(
    JSON.stringify({
      message: 'Un livreur dépose un colis au portail.',
      source: 'colis',
      camera: 'camera.portail',
      evenement: '1797347704.412994-vsyisp',
      duree: 60,
    }),
  );
  assert.deepEqual(item?.visitor, {
    camera: null,
    title: '',
    seconds: 60,
    event: { id: '1797347704.412994-vsyisp', video: false },
  });
  for (const evenement of ['../../api/config', '1797347704.4-x', 'abc', 42])
    assert.equal(parseAnnouncement(JSON.stringify({ message: 'x', evenement }))?.visitor, null);
});
