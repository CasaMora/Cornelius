import { memo, useEffect, useRef } from 'react';
import type { SessionPhase, VoiceActivity } from '../../shared/types';
import './anatole-rabbit.css';

/**
 * Anatole : le lapin bélier de la famille, dessiné en hologramme au cœur de l'orbe.
 *
 * Ajout de la version perso (branche « anatole ») : l'orbe des Frères Poulain reste intacte,
 * le lapin est une couche SVG posée par-dessus, au même endroit que l'ancre de l'orbe.
 * Il réagit à la conversation : en veille il somnole, il s'éveille à l'écoute, et ses
 * oreilles tombantes balancent au rythme de sa voix quand il parle.
 */
interface AnatoleRabbitProps {
  phase: SessionPhase;
  activity?: VoiceActivity | null;
  now: number;
  presence: 'sleeping' | 'aware' | 'recognized';
  readAudio?: () => { input: number; output: number };
}

export const AnatoleRabbit = memo(function AnatoleRabbit({
  phase,
  activity = null,
  now,
  presence,
  readAudio,
}: AnatoleRabbitProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef(readAudio);
  audioRef.current = readAudio;

  // Niveaux sonores lissés, posés en variables CSS (--speak, --listen) à 30 images/s.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    let last = 0;
    let speak = 0;
    let listen = 0;
    const tick = (timestamp: number) => {
      frame = requestAnimationFrame(tick);
      if (timestamp - last < 33) return;
      last = timestamp;
      const level = audioRef.current?.() ?? { input: 0, output: 0 };
      const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
      speak += (clamp(level.output * 3) - speak) * 0.35;
      listen += (clamp(level.input * 3) - listen) * 0.25;
      root.style.setProperty('--speak', speak.toFixed(3));
      root.style.setProperty('--listen', listen.toFixed(3));
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const voicePhase =
    phase === 'ready' && activity && (!activity.endsAt || activity.endsAt > now)
      ? activity.phase
      : 'idle';

  return (
    <div
      ref={rootRef}
      className="anatole-rabbit"
      data-phase={phase}
      data-voice-phase={voicePhase}
      data-presence={presence}
      aria-hidden="true"
    >
      <svg viewBox="0 0 200 200" role="presentation">
        <defs>
          <filter id="anatole-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="anatole-scan" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0" />
            <stop offset="0.5" stopColor="currentColor" stopOpacity="0.55" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          <clipPath id="anatole-silhouette">
            <ellipse cx="100" cy="96" rx="47" ry="41" />
            <path d="M64 70 C44 76 34 104 38 136 C40 156 50 170 60 168 C70 166 72 146 72 126 C72 104 74 86 80 74 Z" />
            <path d="M136 70 C156 76 166 104 162 136 C160 156 150 170 140 168 C130 166 128 146 128 126 C128 104 126 86 120 74 Z" />
          </clipPath>
        </defs>

        <g className="anatole-figure" filter="url(#anatole-glow)">
          {/* Tête */}
          <path className="anatole-line" d="M100 55 C128 55 147 73 147 97 C147 122 127 137 100 137 C73 137 53 122 53 97 C53 73 72 55 100 55 Z" />
          {/* Petite houppette du bélier */}
          <path className="anatole-line anatole-thin" d="M90 58 C93 50 99 48 102 54 C105 48 111 50 112 58" />
          {/* Oreilles tombantes (bélier) */}
          <g className="anatole-ear anatole-ear-left">
            <path className="anatole-line" d="M66 68 C46 74 35 102 38 134 C40 155 50 170 60 168 C71 166 73 146 73 126 C73 104 75 86 81 73" />
            <path className="anatole-line anatole-thin" d="M62 84 C52 100 49 124 52 146" />
          </g>
          <g className="anatole-ear anatole-ear-right">
            <path className="anatole-line" d="M134 68 C154 74 165 102 162 134 C160 155 150 170 140 168 C129 166 127 146 127 126 C127 104 125 86 119 73" />
            <path className="anatole-line anatole-thin" d="M138 84 C148 100 151 124 148 146" />
          </g>
          {/* Yeux */}
          <g className="anatole-eyes">
            <ellipse className="anatole-eye" cx="83" cy="94" rx="5.5" ry="6.5" />
            <ellipse className="anatole-eye" cx="117" cy="94" rx="5.5" ry="6.5" />
            <circle className="anatole-spark" cx="85" cy="91.5" r="1.6" />
            <circle className="anatole-spark" cx="119" cy="91.5" r="1.6" />
            <path className="anatole-lid" d="M76 94 Q83 99 90 94" />
            <path className="anatole-lid" d="M110 94 Q117 99 124 94" />
          </g>
          {/* Truffe et bouche */}
          <path className="anatole-nose" d="M95 109 L105 109 L100 115 Z" />
          <path className="anatole-line anatole-thin anatole-mouth" d="M100 115 L100 119 M100 119 C97 123 92 123 90 120 M100 119 C103 123 108 123 110 120" />
          {/* Moustaches */}
          <g className="anatole-whiskers">
            <path className="anatole-line anatole-thin" d="M88 114 L62 108 M88 117 L60 118 M88 120 L64 128" />
            <path className="anatole-line anatole-thin" d="M112 114 L138 108 M112 117 L140 118 M112 120 L136 128" />
          </g>
          {/* Joues */}
          <path className="anatole-line anatole-faint" d="M62 112 C66 126 78 134 92 136 M138 112 C134 126 122 134 108 136" />
        </g>

        {/* Balayage holographique, limité à la silhouette */}
        <g clipPath="url(#anatole-silhouette)">
          <rect className="anatole-scan" x="20" y="-40" width="160" height="40" fill="url(#anatole-scan)" />
        </g>
      </svg>
    </div>
  );
});
