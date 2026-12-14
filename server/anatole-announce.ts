/**
 * Version perso « Anatole » : annonces vocales déclenchées par Home Assistant.
 *
 * Home Assistant publie un message sur le sujet MQTT `anatole/annonce` (texte brut, ou JSON
 * `{"message": "...", "source": "..."}`). Anatole le dit avec sa voix (OpenAI TTS, voix Cedar)
 * sur le haut-parleur de l'ordinateur (pw-play, donc le Jabra par défaut), et le miroir anime
 * l'orbe en lisant `GET /api/anatole/annonce`.
 *
 * - Une annonce à la fois, dans l'ordre d'arrivée (file de 5 au plus).
 * - Pendant une conversation, l'annonce attend jusqu'à 30 s qu'elle se termine, puis est
 *   abandonnée : Anatole ne coupe jamais la parole.
 * - Les heures calmes et le choix des événements se règlent dans les automatisations.
 *
 * Visiteur à l'écran : le JSON peut aussi porter `"camera": "camera.portail"` (et `"titre"`,
 * `"duree"` en secondes, 45 par défaut, 120 au plus). Le miroir affiche alors l'image en direct de
 * cette caméra pendant la durée, même si la voix attend la fin d'une conversation. L'image est lue
 * par le serveur chez Home Assistant (`/api/camera_proxy`) avec la connexion de Cornelius, et
 * servie au miroir seulement pendant la fenêtre d'affichage.
 */
import { spawn } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import mqtt from 'mqtt';

export const ANNOUNCE_TOPIC = 'anatole/annonce';
const MAX_LENGTH = 300;
const MAX_QUEUE = 5;
const CONVERSATION_WAIT_MS = 30_000;

interface AnnounceDeps {
  openaiKey: () => string | undefined;
  /** Connexion Home Assistant de Cornelius : sert à lire l'image d'une caméra (sonnette). */
  homeAssistant: () => { url: string; token: string; enabled: boolean };
  /** Vrai tant qu'une conversation est ouverte ou en train de s'ouvrir. */
  conversationActive: () => boolean;
  log: (level: 'info' | 'warn' | 'error', event: string, details?: Record<string, unknown>) => void;
}

interface AnnounceState {
  speaking: boolean;
  text: string;
  source: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Visitor {
  camera: string;
  title: string;
  seconds: number;
}

const VISITOR_DEFAULT_S = 45;
const VISITOR_MAX_S = 120;

export function parseAnnouncement(
  raw: string,
): { text: string; source: string; visitor: Visitor | null } | null {
  let text = raw.trim();
  let source = 'home-assistant';
  let visitor: Visitor | null = null;
  if (text.startsWith('{')) {
    try {
      const value = JSON.parse(text) as {
        message?: unknown;
        source?: unknown;
        camera?: unknown;
        titre?: unknown;
        duree?: unknown;
      };
      text = typeof value.message === 'string' ? value.message.trim() : '';
      if (typeof value.source === 'string' && value.source.trim())
        source = value.source.trim().slice(0, 40);
      if (typeof value.camera === 'string' && /^camera\.[a-z0-9_]{1,80}$/.test(value.camera)) {
        const asked = Number(value.duree);
        visitor = {
          camera: value.camera,
          title: typeof value.titre === 'string' ? value.titre.trim().slice(0, 60) : '',
          seconds: Number.isFinite(asked)
            ? Math.min(VISITOR_MAX_S, Math.max(10, Math.round(asked)))
            : VISITOR_DEFAULT_S,
        };
      }
    } catch {
      return null;
    }
  }
  if (!text) return null;
  return { text: text.slice(0, MAX_LENGTH), source, visitor };
}

export function registerAnatoleAnnounce(
  app: FastifyInstance,
  deps: AnnounceDeps,
): { enqueue(raw: string): void } {
  const state: AnnounceState = { speaking: false, text: '', source: '' };
  // Caméra à montrer sur le miroir (sonnette) et fin de la fenêtre d'affichage.
  let visitor: (Visitor & { until: number }) | null = null;
  const visitorActive = () => (visitor && visitor.until > Date.now() ? visitor : null);
  const queue: Array<{ text: string; source: string }> = [];
  let running = false;

  /** Synthèse OpenAI ; une seconde tentative si la première dépasse le délai ou échoue côté serveur. */
  async function synthesize(text: string): Promise<Buffer> {
    const key = deps.openaiKey();
    if (!key) throw new Error('clé OpenAI absente');
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'gpt-4o-mini-tts',
            voice: 'cedar',
            input: text,
            instructions:
              'Tu es Anatole, l’assistant de la maison. Parle en français, d’un ton chaleureux et posé, un peu complice.',
            response_format: 'wav',
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (response.ok) return Buffer.from(await response.arrayBuffer());
        if (response.status < 500 || attempt >= 2)
          throw new Error(`synthèse vocale : HTTP ${response.status}`);
      } catch (error) {
        const retryable =
          error instanceof Error && /timeout|abort|fetch failed/i.test(String(error));
        if (!retryable || attempt >= 2) throw error;
      }
      deps.log('warn', 'Annonce d’Anatole : synthèse lente, nouvel essai', { attempt });
    }
  }

  async function speak(text: string): Promise<void> {
    const audio = await synthesize(text);
    const file = join(tmpdir(), `anatole-annonce-${Date.now()}.wav`);
    await writeFile(file, audio);
    try {
      state.speaking = true;
      await new Promise<void>((resolve, reject) => {
        const player = spawn('pw-play', [file], { stdio: 'ignore' });
        const timer = setTimeout(() => player.kill('SIGTERM'), 60_000);
        player.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        player.on('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } finally {
      state.speaking = false;
      await unlink(file).catch(() => undefined);
    }
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const item = queue.shift()!;
        const deadline = Date.now() + CONVERSATION_WAIT_MS;
        while (deps.conversationActive() && Date.now() < deadline) await sleep(1_000);
        if (deps.conversationActive()) {
          deps.log('info', 'Annonce abandonnée (conversation en cours)', { source: item.source });
          continue;
        }
        state.text = item.text;
        state.source = item.source;
        try {
          await speak(item.text);
          deps.log('info', 'Annonce d’Anatole', { source: item.source, length: item.text.length });
        } catch (error) {
          deps.log('error', 'Échec de l’annonce d’Anatole', {
            source: item.source,
            error: String(error),
          });
        }
      }
    } finally {
      running = false;
    }
  }

  function enqueue(raw: string) {
    const item = parseAnnouncement(raw);
    if (!item) return;
    if (item.visitor) {
      visitor = { ...item.visitor, until: Date.now() + item.visitor.seconds * 1000 };
      deps.log('info', 'Visiteur affiché sur le miroir', {
        camera: item.visitor.camera,
        seconds: item.visitor.seconds,
      });
    }
    if (queue.length >= MAX_QUEUE) queue.shift();
    queue.push({ text: item.text, source: item.source });
    void drain();
  }

  const url = process.env.ANATOLE_MQTT_URL;
  if (url) {
    const client = mqtt.connect(url, {
      username: process.env.ANATOLE_MQTT_USER,
      password: process.env.ANATOLE_MQTT_PASSWORD,
      clientId: `anatole-${Math.random().toString(16).slice(2, 10)}`,
      reconnectPeriod: 10_000,
    });
    client.on('connect', () => {
      client.subscribe(ANNOUNCE_TOPIC, { qos: 1 });
      deps.log('info', 'Annonces Anatole : MQTT connecté', { topic: ANNOUNCE_TOPIC });
    });
    client.on('error', (error) =>
      deps.log('warn', 'Annonces Anatole : erreur MQTT', { error: error.message }),
    );
    client.on('message', (topic, payload) => {
      if (topic === ANNOUNCE_TOPIC) enqueue(payload.toString('utf8'));
    });
    app.addHook('onClose', async () => {
      await client.endAsync().catch(() => undefined);
    });
  } else {
    deps.log('warn', 'Annonces Anatole : ANATOLE_MQTT_URL absent, annonces désactivées');
  }

  // Lu par le miroir pour animer l'orbe et afficher le texte pendant l'annonce.
  app.get('/api/anatole/annonce', async () => {
    const shown = visitorActive();
    return {
      speaking: state.speaking,
      text: state.speaking ? state.text : '',
      source: state.speaking ? state.source : '',
      visitor: shown ? { title: shown.title, until: shown.until } : null,
    };
  });

  // Image en direct de la caméra du visiteur, seulement pendant la fenêtre d'affichage.
  app.get('/api/anatole/visiteur.jpg', async (_request, reply) => {
    const shown = visitorActive();
    const ha = deps.homeAssistant();
    if (!shown || !ha.enabled || !ha.url || !ha.token)
      return reply.code(404).send({ error: 'Aucun visiteur à afficher.' });
    try {
      const response = await fetch(
        `${ha.url.replace(/\/+$/, '')}/api/camera_proxy/${shown.camera}`,
        { headers: { Authorization: `Bearer ${ha.token}` }, signal: AbortSignal.timeout(8_000) },
      );
      if (!response.ok) return reply.code(502).send({ error: 'Caméra indisponible.' });
      reply.header('Cache-Control', 'no-store');
      reply.type(response.headers.get('content-type') ?? 'image/jpeg');
      return reply.send(Buffer.from(await response.arrayBuffer()));
    } catch {
      return reply.code(502).send({ error: 'Caméra indisponible.' });
    }
  });

  // Autres sources d'annonces d'Anatole (énergie) : même file, mêmes règles.
  return { enqueue };
}
