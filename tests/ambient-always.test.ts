import assert from 'node:assert/strict';
import test from 'node:test';
import { ambientProfile } from '../shared/ambient.js';
import type { MirrorState } from '../shared/types.js';

const state = (overrides: {
  ambientAlways?: boolean;
  people?: { profileId: string | null }[];
  privacyMode?: boolean;
  browserConnected?: boolean;
  activeProfile?: string | null;
}): MirrorState => {
  const people = overrides.people ?? [];
  return {
    browserConnected: overrides.browserConnected ?? true,
    privacyMode: overrides.privacyMode ?? false,
    ambientAlways: overrides.ambientAlways,
    activeProfile: overrides.activeProfile ? { id: overrides.activeProfile } : null,
    presence: {
      state: people.length ? 'present' : 'absent',
      health: 'ok',
      peopleCount: people.length,
      people,
    },
  } as unknown as MirrorState;
};

test('affichage permanent : sans présence, rien par défaut ; le foyer avec ambientAlways', () => {
  assert.equal(ambientProfile(state({})), undefined);
  assert.equal(ambientProfile(state({ ambientAlways: true })), null);
  // Une personne reconnue devant le miroir : ses sources, comme avant.
  assert.equal(
    ambientProfile(
      state({ ambientAlways: true, people: [{ profileId: 'eric' }], activeProfile: 'eric' }),
    ),
    'eric',
  );
  // Miroir fermé, ou mode vie privée avec plusieurs personnes : rien, même avec ambientAlways.
  assert.equal(ambientProfile(state({ ambientAlways: true, browserConnected: false })), undefined);
  assert.equal(
    ambientProfile(
      state({
        ambientAlways: true,
        privacyMode: true,
        people: [{ profileId: null }, { profileId: null }],
      }),
    ),
    undefined,
  );
});
