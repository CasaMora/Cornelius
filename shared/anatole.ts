/**
 * Identité d'Anatole, la version de Cornelius de la maison d'Eric (branche `anatole`).
 * Un seul endroit à changer : le nom affiché, le numéro de version d'Anatole et la version
 * de Cornelius sur laquelle elle s'appuie. La version de Cornelius (package.json) reste celle
 * des Frères Poulain : les modules et les mises à jour s'y fient.
 */
export const ANATOLE = {
  name: 'Anatole',
  version: '1.0',
  base: 'Cornelius 0.4.1',
} as const;

/** « Anatole 1.0 », pour l'administration et la page de présentation. */
export const anatoleLabel = `${ANATOLE.name} ${ANATOLE.version}`;
