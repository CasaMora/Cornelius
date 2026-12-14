import type { MirrorState } from './types.js';

/**
 * undefined : ne rien afficher ; null : sources du foyer uniquement.
 * Avec `ambientAlways` (Anatole, caméra allumée seulement au mot d'appel), les sources du foyer
 * restent affichées sans présence confirmée ; une source personnelle attend toujours que sa
 * propriétaire soit reconnue, et le mode vie privée garde la priorité.
 */
export function ambientProfile(state: MirrorState): string | null | undefined {
  if (!state.browserConnected || (state.privacyMode && state.presence.peopleCount > 1))
    return undefined;
  if (
    state.presence.health !== 'ok' ||
    state.presence.state === 'absent' ||
    state.presence.peopleCount === 0
  )
    return state.ambientAlways ? null : undefined;
  const profileId = state.activeProfile?.id;
  return profileId && state.presence.people.some((person) => person.profileId === profileId)
    ? profileId
    : null;
}
