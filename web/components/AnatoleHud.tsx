import { memo, useEffect, useState } from 'react';
import './anatole-hud.css';

/**
 * Affichage « Jarvis » autour de l'orbe d'Anatole (version perso) : heure, date, température
 * extérieure, puis production solaire, batteries et consommation de la maison, lues dans
 * Home Assistant par le serveur (/api/anatole/hud) toutes les 20 secondes.
 */
interface Hud {
  connected: boolean;
  place: string;
  outdoor: number | null;
  solar: number | null;
  battery: number | null;
  home: number | null;
}

const number = (value: number | null, digits = 0) =>
  value === null
    ? '—'
    : value.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const AnatoleHud = memo(function AnatoleHud(_props: { now?: number }) {
  const [hud, setHud] = useState<Hud | null>(null);
  // Horloge propre : l'heure de Cornelius n'avance qu'à chaque événement du miroir.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const response = await fetch('/api/anatole/hud', { cache: 'no-store' });
        if (response.ok && alive) setHud((await response.json()) as Hud);
      } catch {
        // Réseau ou Home Assistant indisponible : on garde les dernières valeurs.
      }
    };
    void load();
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const date = new Date(clock);
  const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const day = date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const low = hud?.battery !== null && hud?.battery !== undefined && hud.battery < 20;

  return (
    <div className="anatole-hud" aria-hidden="true">
      <div className="anatole-hud-top">
        <div>
          <div className="anatole-hud-clock">{time}</div>
          <div className="anatole-hud-label">{day}</div>
        </div>
        <div className="anatole-hud-right">
          <div className="anatole-hud-label">Extérieur</div>
          <div className="anatole-hud-value">{number(hud?.outdoor ?? null, 1)} °C</div>
          <div className="anatole-hud-label anatole-hud-place">{hud?.place ?? 'Castagniers'}</div>
        </div>
      </div>
      <div className="anatole-hud-bottom">
        <div>
          <div className="anatole-hud-label">Solaire</div>
          <div className="anatole-hud-value">{number(hud?.solar ?? null)} W</div>
        </div>
        <div className="anatole-hud-center">
          <div className="anatole-hud-label">Batteries</div>
          <div className={`anatole-hud-value${low ? ' anatole-hud-low' : ''}`}>
            {number(hud?.battery ?? null)} %
          </div>
        </div>
        <div className="anatole-hud-right">
          <div className="anatole-hud-label">Maison</div>
          <div className="anatole-hud-value">{number(hud?.home ?? null)} W</div>
        </div>
      </div>
    </div>
  );
});
