import { memo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SessionPhase, VoiceActivity } from '../../shared/types';
import mesh from './anatole-mesh.json';

/**
 * Anatole : le lapin bélier de la famille, en hologramme 3D au cœur de l'orbe.
 *
 * Ajout de la version perso (branche « anatole »), d'après le design « Anatole — orbe » :
 * lapin facetté bleu Jarvis, anneaux, particules, circuits violets et onde vocale.
 * L'orbe des Frères Poulain reste en dessous ; cette couche la recouvre à l'ancre de l'orbe.
 * Les états suivent la vraie conversation : veille, écoute (ou réflexion), parole, et la
 * bouche suit le volume réel de la voix d'Anatole.
 */
interface AnatoleRabbitProps {
  phase: SessionPhase;
  activity?: VoiceActivity | null;
  now: number;
  presence: 'sleeping' | 'aware' | 'recognized';
  readAudio?: () => { input: number; output: number };
}

type Vec3 = [number, number, number];
const V = mesh.v as Vec3[];
const F = mesh.f as Vec3[];
const EYES_AND_NOSE: Array<[number, 'eye' | 'nose']> = [
  [476, 'eye'],
  [705, 'eye'],
  [554, 'nose'],
];

// Normales des faces, orientées vers l'extérieur.
const FN: Vec3[] = F.map(([a, b, c]) => {
  const A = V[a]!;
  const B = V[b]!;
  const C = V[c]!;
  const u: Vec3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
  const v: Vec3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
});
{
  let flip = 0;
  F.forEach((f, i) => {
    const c = V[f[0]]!;
    const n = FN[i]!;
    if (c[0] * n[0] + (c[1] + 0.2) * n[1] + c[2] * n[2] < 0) flip++;
  });
  if (flip > F.length / 2)
    FN.forEach((n) => {
      n[0] = -n[0];
      n[1] = -n[1];
      n[2] = -n[2];
    });
}

// Décor fixe : circuits et particules, tirés d'un hasard reproductible.
function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const R = seeded(7);
const TRACES = Array.from({ length: 18 }, () => {
  let x = R();
  let y = R() < 0.5 ? R() * 0.3 : 0.7 + R() * 0.3;
  const pts: Array<[number, number]> = [[x, y]];
  const dir = R() < 0.5 ? 1 : -1;
  for (let k = 0; k < 4; k++) {
    const L = 0.04 + R() * 0.12;
    if (k % 2 === 0) x += dir * L;
    else {
      y += (R() < 0.5 ? 1 : -1) * L * 0.6;
      x += dir * L * 0.6;
    }
    pts.push([x, y]);
  }
  return { pts, ph: R() * 10, sp: 0.15 + R() * 0.25 };
});
const PARTICLES = Array.from({ length: 90 }, () => ({
  a: R() * 6.283,
  r: 0.28 + R() * 0.22,
  s: (R() - 0.5) * 0.3,
  z: R(),
}));

/** Image en direct (sonnette) ou passage enregistré par Frigate. */
interface Visitor {
  title: string;
  until: number;
  kind?: 'live' | 'event';
  video?: boolean;
}

/**
 * Passage Frigate : la photo du moment le plus net, puis l'animation du passage en boucle ; ou
 * la vidéo complète, sans le son. Servis par le serveur seulement pendant l'affichage.
 */
function Passage({ video, until }: { video: boolean; until: number }) {
  const [animated, setAnimated] = useState(false);
  useEffect(() => {
    if (video) return;
    const timer = setTimeout(() => setAnimated(true), 3500);
    return () => clearTimeout(timer);
  }, [video]);
  if (video)
    return (
      <video
        src={`/api/anatole/passage/video.mp4?i=${until}`}
        poster={`/api/anatole/passage/photo.jpg?i=${until}`}
        autoPlay
        muted
        playsInline
        loop
      />
    );
  return (
    <img
      src={
        animated
          ? `/api/anatole/passage/animation.gif?i=${until}`
          : `/api/anatole/passage/photo.jpg?i=${until}`
      }
      alt=""
    />
  );
}

export const AnatoleRabbit = memo(function AnatoleRabbit({
  phase,
  activity = null,
  now,
  presence,
  readAudio,
}: AnatoleRabbitProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const voicePhase =
    phase === 'ready' && activity && (!activity.endsAt || activity.endsAt > now)
      ? activity.phase
      : 'idle';
  // Annonces envoyées par Home Assistant (version perso) : l'orbe parle pendant l'annonce.
  const [announce, setAnnounce] = useState({ speaking: false, text: '' });
  // Visiteur (sonnette) : caméra en direct affichée à côté de l'orbe pendant quelques secondes.
  // Ou passage enregistré par Frigate (« montre-moi le livreur ») : photo, animation ou vidéo.
  const [visitor, setVisitor] = useState<Visitor | null>(null);
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const response = await fetch('/api/anatole/annonce', { cache: 'no-store' });
        if (response.ok && alive) {
          const value = (await response.json()) as {
            speaking: boolean;
            text: string;
            visitor?: Visitor | null;
          };
          const next = { speaking: value.speaking, text: value.text };
          setAnnounce((previous) =>
            previous.speaking === next.speaking && previous.text === next.text ? previous : next,
          );
          const seen = value.visitor ?? null;
          setVisitor((previous) =>
            previous?.until === seen?.until && previous?.title === seen?.title ? previous : seen,
          );
        }
      } catch {
        // Serveur indisponible : pas d'annonce affichée.
      }
    };
    const timer = setInterval(poll, 700);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  // Rafraîchit l'image du visiteur chaque seconde tant qu'elle est affichée (direct seulement :
  // un passage enregistré montre sa photo puis son animation).
  useEffect(() => {
    if (!visitor || visitor.kind === 'event') return;
    const timer = setInterval(() => setFrame((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [visitor]);
  const live = useRef({ voicePhase, presence, readAudio, announcing: announce.speaking });
  live.current = { voicePhase, presence, readAudio, announcing: announce.speaking };

  useEffect(() => {
    const cv = canvasRef.current;
    const cx = cv?.getContext('2d');
    if (!cv || !cx) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let W = 0;
    let H = 0;
    let DPR = 1;
    const resize = () => {
      DPR = Math.min(devicePixelRatio || 1, 2);
      const r = cv.getBoundingClientRect();
      W = cv.width = Math.max(1, Math.round(r.width * DPR));
      H = cv.height = Math.max(1, Math.round(r.height * DPR));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(cv);

    const amount = { listen: 0, speak: 0, awake: 0 };
    let voice = 0;
    let frame = 0;
    let last = 0;
    const t0 = performance.now();

    const draw = (stamp: number) => {
      frame = requestAnimationFrame(draw);
      if (document.hidden || stamp - last < (reduced.matches ? 250 : 33)) return;
      last = stamp;
      const t = (stamp - t0) / 1000;
      const { voicePhase: phaseNow, presence: pr, readAudio: audio, announcing } = live.current;
      const vp = announcing ? 'speaking' : phaseNow;
      const ease = (k: keyof typeof amount, on: boolean) =>
        (amount[k] += ((on ? 1 : 0) - amount[k]) * 0.08);
      ease('listen', vp === 'listening' || vp === 'thinking');
      ease('speak', vp === 'speaking');
      ease('awake', pr !== 'sleeping' || vp !== 'idle');
      const L = amount.listen;
      const S = amount.speak;
      const out = audio?.().output ?? 0;
      voice += (Math.min(1, Math.max(0, (Number.isFinite(out) ? out : 0) * 3)) - voice) * 0.4;
      const synthetic =
        (0.5 + 0.5 * Math.sin(t * 11) * Math.sin(t * 4.3 + 1)) * (0.6 + 0.4 * Math.sin(t * 23));
      const talk = S * (voice > 0.03 ? voice : synthetic * 0.6);
      const thinking = vp === 'thinking' ? 1 : 0;

      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.globalCompositeOperation = 'source-over';
      cx.clearRect(0, 0, W, H);
      const ox = W / 2;
      const oy = H / 2;
      const OR = Math.min(W, H) * 0.3;

      // Fond : disque sombre qui recouvre l'orbe d'origine, fondu sur les bords.
      const bg = cx.createRadialGradient(ox, oy, 0, ox, oy, Math.min(W, H) / 2);
      bg.addColorStop(0, 'rgba(10,22,54,0.97)');
      bg.addColorStop(0.72, 'rgba(4,8,22,0.92)');
      bg.addColorStop(1, 'rgba(2,4,11,0)');
      cx.fillStyle = bg;
      cx.fillRect(0, 0, W, H);
      cx.globalAlpha = 0.55 + 0.45 * amount.awake;
      cx.globalCompositeOperation = 'lighter';

      // Circuits violets et leurs impulsions.
      for (const tr of TRACES) {
        cx.strokeStyle = 'rgba(150,90,255,.18)';
        cx.lineWidth = 1.2 * DPR;
        cx.beginPath();
        tr.pts.forEach((p, i) =>
          i ? cx.lineTo(p[0] * W, p[1] * H) : cx.moveTo(p[0] * W, p[1] * H),
        );
        cx.stroke();
        const f = (t * tr.sp * (1 + S * 2 + L) + tr.ph) % 1.6;
        if (f < 1) {
          const segs = tr.pts.length - 1;
          const u = f * segs;
          const i = Math.floor(u);
          const r = u - i;
          const a = tr.pts[i]!;
          const b = tr.pts[i + 1]!;
          const px = (a[0] + (b[0] - a[0]) * r) * W;
          const py = (a[1] + (b[1] - a[1]) * r) * H;
          const g = cx.createRadialGradient(px, py, 0, px, py, 9 * DPR);
          g.addColorStop(0, 'rgba(220,170,255,.9)');
          g.addColorStop(1, 'rgba(150,80,255,0)');
          cx.fillStyle = g;
          cx.fillRect(px - 9 * DPR, py - 9 * DPR, 18 * DPR, 18 * DPR);
        }
      }

      // Halo et anneaux.
      const pulse =
        1 + 0.03 * Math.sin(t * 1.6) + 0.08 * L * (0.5 + 0.5 * Math.sin(t * 5)) + 0.12 * talk;
      const hg = cx.createRadialGradient(ox, oy, OR * 0.2, ox, oy, OR * 1.5 * pulse);
      hg.addColorStop(0, `rgba(30,120,255,${0.22 + 0.15 * S})`);
      hg.addColorStop(0.6, 'rgba(20,70,200,.08)');
      hg.addColorStop(1, 'rgba(0,0,0,0)');
      cx.fillStyle = hg;
      cx.fillRect(0, 0, W, H);
      const ring = (r: number, w: number, a: number, dash: number[], rot: number, rgb: string) => {
        cx.save();
        cx.translate(ox, oy);
        cx.rotate(rot);
        cx.setLineDash(dash.map((d) => d * DPR));
        cx.strokeStyle = `rgba(${rgb},${a})`;
        cx.lineWidth = w * DPR;
        cx.beginPath();
        cx.arc(0, 0, r, 0, 7);
        cx.stroke();
        cx.restore();
      };
      ring(OR * pulse, 2, 0.55 + 0.3 * L, [], 0, '90,190,255');
      ring(OR * 1.08, 1.2, 0.4, [2, 10], t * 0.2 * (1 + thinking * 3), '120,200,255');
      ring(
        OR * 1.17,
        3,
        0.35 + 0.3 * L,
        [40, 18, 6, 18],
        -t * 0.35 * (1 + L * 2 + thinking * 2),
        '170,110,255',
      );
      ring(OR * 1.26, 1, 0.25, [1, 5], t * 0.08, '120,200,255');
      cx.save();
      cx.translate(ox, oy);
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * 6.283;
        const l = i % 6 ? 5 : 12;
        cx.strokeStyle = `rgba(110,190,255,${i % 6 ? 0.2 : 0.5})`;
        cx.lineWidth = DPR;
        cx.beginPath();
        cx.moveTo(Math.cos(a) * OR * 1.32, Math.sin(a) * OR * 1.32);
        cx.lineTo(Math.cos(a) * (OR * 1.32 + l * DPR), Math.sin(a) * (OR * 1.32 + l * DPR));
        cx.stroke();
      }
      cx.restore();

      // Onde vocale autour de l'orbe.
      if (S > 0.02 || L > 0.02) {
        cx.save();
        cx.translate(ox, oy);
        cx.beginPath();
        for (let i = 0; i <= 180; i++) {
          const a = (i / 180) * 6.283;
          const amp =
            (S * talk * 22 + L * 4) *
            DPR *
            (Math.sin(a * 7 + t * 9) * 0.5 +
              Math.sin(a * 13 - t * 14) * 0.35 +
              Math.sin(a * 3 + t * 3) * 0.3);
          const r = OR * 1.03 + amp;
          if (i) cx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          else cx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        cx.strokeStyle = `rgba(140,220,255,${0.5 * Math.max(S, L)})`;
        cx.lineWidth = 1.5 * DPR;
        cx.stroke();
        cx.restore();
      }

      // Particules.
      for (const p of PARTICLES) {
        p.a += p.s * 0.01 * (1 + S * 3);
        const r = OR * (p.r * 2.6 + 0.05 * Math.sin(t + p.z * 9));
        const x = ox + Math.cos(p.a) * r;
        const y = oy + Math.sin(p.a) * r * 0.92;
        cx.fillStyle = `rgba(${p.z > 0.7 ? '190,140,255' : '120,200,255'},${0.25 + 0.35 * Math.sin(t * 2 + p.z * 20) ** 2})`;
        cx.fillRect(x, y, 1.6 * DPR, 1.6 * DPR);
      }

      // Le lapin : rotation lente, tête qui hoche quand il parle et se dresse quand il écoute.
      const yaw = Math.sin(t * 0.3) * 0.32;
      const pitch = -0.12 + 0.06 * Math.sin(t * 0.5) - 0.08 * L;
      const ry = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const rp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const breathe = 1 + 0.015 * Math.sin(t * 2.2);
      const hop = Math.abs(Math.sin(t * 6)) * talk * 0.05;
      const sc = OR * 0.72;
      const P = V.map(([x0, y0, z0]): Vec3 => {
        let y = y0;
        let z = z0;
        if (y > 0.05) {
          const ny = y - 0.1;
          const a = 0.12 * talk - 0.1 * L;
          const y2 = ny * Math.cos(a) - z * Math.sin(a) + 0.1;
          z = ny * Math.sin(a) + z * Math.cos(a);
          y = y2;
        }
        y = y * breathe + hop;
        const X = x0 * ry + z * sy;
        let Z = -x0 * sy + z * ry;
        const Y = y * rp - Z * sp;
        Z = y * sp + Z * rp;
        const persp = 3 / (3 - Z);
        return [ox + X * sc * persp, oy - (Y - 0.05) * sc * persp + OR * 0.08, Z];
      });
      const tri = F.map((f, i) => {
        const n = FN[i]!;
        const nx = n[0] * ry + n[2] * sy;
        let nz = -n[0] * sy + n[2] * ry;
        const ny = n[1] * rp - nz * sp;
        nz = n[1] * sp + nz * rp;
        return { i, z: (P[f[0]]![2] + P[f[1]]![2] + P[f[2]]![2]) / 3, nx, ny, nz };
      }).sort((a, b) => a.z - b.z);
      cx.lineJoin = 'round';
      const scan = ((t * 0.6 * (1 + thinking * 2)) % 1.4) - 0.2;
      for (const { i, nx, ny, nz } of tri) {
        const f = F[i]!;
        const a = P[f[0]]!;
        const b = P[f[1]]!;
        const c = P[f[2]]!;
        const lam = Math.max(0, nx * -0.4 + ny * 0.6 + nz * 0.7);
        const fres = 1 - Math.abs(nz);
        const yy = (a[1] + b[1] + c[1]) / 3;
        const sl = Math.exp(-(((yy - (oy - OR + scan * OR * 2)) / (OR * 0.08)) ** 2));
        const front = nz > 0;
        const al = (front ? 0.07 : 0.015) + lam * 0.09 + fres * 0.14 + sl * 0.25 + talk * 0.06;
        cx.fillStyle = `rgba(${(40 + sl * 120) | 0},${(120 + lam * 60 + sl * 80) | 0},255,${al})`;
        cx.strokeStyle = `rgba(120,210,255,${(front ? 0.12 : 0.03) + fres * 0.4 + sl * 0.4})`;
        cx.lineWidth = 0.7 * DPR;
        cx.beginPath();
        cx.moveTo(a[0], a[1]);
        cx.lineTo(b[0], b[1]);
        cx.lineTo(c[0], c[1]);
        cx.closePath();
        cx.fill();
        cx.stroke();
      }

      // Yeux (mi-clos en veille, clignements) et truffe.
      const sleepy = 1 - amount.awake;
      for (const [vi, kind] of EYES_AND_NOSE) {
        const [ex, ey, Z] = P[vi]!;
        if (Z < 0.15) continue;
        const vis = Math.min(1, (Z - 0.15) * 4);
        cx.save();
        cx.translate(ex, ey);
        if (kind === 'eye') {
          const blink = t % 4.2 < 0.12 ? 0.12 : 1;
          cx.scale(1, Math.min(blink, 1 - sleepy * 0.8));
          cx.globalCompositeOperation = 'source-over';
          cx.fillStyle = `rgba(2,8,30,${0.85 * vis})`;
          cx.beginPath();
          cx.ellipse(0, 0, OR * 0.055, OR * 0.065, 0, 0, 7);
          cx.fill();
          cx.globalCompositeOperation = 'lighter';
          const g = cx.createRadialGradient(0, 0, 0, 0, 0, OR * 0.05);
          g.addColorStop(0, `rgba(235,250,255,${vis})`);
          g.addColorStop(0.4, `rgba(90,210,255,${0.8 * vis})`);
          g.addColorStop(1, 'rgba(40,120,255,0)');
          cx.fillStyle = g;
          cx.beginPath();
          cx.arc(0, 0, OR * 0.05, 0, 7);
          cx.fill();
          cx.fillStyle = `rgba(255,255,255,${vis})`;
          cx.beginPath();
          cx.arc(-OR * 0.012, -OR * 0.015, OR * 0.012, 0, 7);
          cx.fill();
        } else {
          const g = cx.createRadialGradient(0, 0, 0, 0, 0, OR * 0.04 * (1 + L * 0.3));
          g.addColorStop(0, `rgba(230,170,255,${vis})`);
          g.addColorStop(1, 'rgba(150,80,255,0)');
          cx.fillStyle = g;
          cx.beginPath();
          cx.arc(0, 0, OR * 0.04, 0, 7);
          cx.fill();
        }
        cx.restore();
      }

      // Socle lumineux.
      cx.save();
      cx.translate(ox, oy + OR * 0.86);
      cx.scale(1, 0.22);
      [0.55, 0.4].forEach((r, k) => {
        cx.strokeStyle = `rgba(110,190,255,${0.35 - k * 0.15})`;
        cx.lineWidth = 2 * DPR;
        cx.beginPath();
        cx.arc(0, 0, OR * r * (1 + 0.04 * Math.sin(t * 2 + k)), 0, 7);
        cx.stroke();
      });
      cx.restore();
      cx.globalAlpha = 1;
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return (
    <div
      className="anatole-rabbit"
      data-phase={phase}
      data-voice-phase={voicePhase}
      data-presence={presence}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} />
      <div className="anatole-name">ANATOLE</div>
      {announce.speaking && <div className="anatole-subtitle">{announce.text}</div>}
      {visitor &&
        createPortal(
          <div className="anatole-visitor" data-kind={visitor.kind ?? 'live'}>
            <div className="anatole-visitor-title">
              {visitor.title || (visitor.kind === 'event' ? 'Passage' : 'Quelqu’un sonne')}
            </div>
            {visitor.kind === 'event' ? (
              <Passage key={visitor.until} video={visitor.video === true} until={visitor.until} />
            ) : (
              <img src={`/api/anatole/visiteur.jpg?i=${visitor.until}-${frame}`} alt="" />
            )}
          </div>,
          document.body,
        )}
    </div>
  );
});
