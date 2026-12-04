import crypto from 'node:crypto';
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  addTranscriptSegment,
  getMeeting,
  getSpeakers,
} from '../db.js';
import { createSpeechProviderChain, SpeechProvider } from '../stt/index.js';

interface ActiveSession {
  meetingId: string;
  startedAtMs: number;
  providers: Map<'microphone' | 'tab', SpeechProvider>;
  clients: Set<WebSocket>;
}

const sessions = new Map<string, ActiveSession>();

async function getOrCreateSession(
  meetingId: string,
  language: string
): Promise<ActiveSession> {
  const existing = sessions.get(meetingId);
  if (existing) return existing;

  const session: ActiveSession = {
    meetingId,
    startedAtMs: Date.now(),
    providers: new Map(),
    clients: new Set(),
  };
  sessions.set(meetingId, session);

  const initProvider = async (sourceType: 'microphone' | 'tab') => {
    const candidates = createSpeechProviderChain(language, sourceType);
    let activeProvider: SpeechProvider = candidates[candidates.length - 1];

    for (const candidate of candidates) {
      candidate.onTranscript((ev) => {
        const nowMs = Date.now();
        const latencyMs = ev.capturedAtMs ? Math.max(40, nowMs - ev.capturedAtMs) : undefined;
        const segId = ev.isFinal
          ? crypto.randomUUID()
          : `interim_${sourceType}_${ev.speakerId}`;

        if (ev.isFinal) {
          const saved = addTranscriptSegment({
            id: segId,
            meetingId,
            speakerId: ev.speakerId,
            sourceType,
            text: ev.text,
            startTime: ev.startTime,
            endTime: ev.endTime,
            isFinal: true,
            latencyMs,
          });
          broadcast(session, { type: 'transcript', segment: saved });
          const insight = detectLiveInsight(saved);
          if (insight) {
            broadcast(session, { type: 'live_insight', insight });
          }
        } else {
          const speakers = getSpeakers(meetingId);
          const found = speakers.find((s) => s.speakerId === ev.speakerId);
          const speakerName =
            found?.displayName ||
            (ev.speakerId === 'mic_you'
              ? 'You'
              : ev.speakerId.startsWith('tab_speaker_')
                ? `Remote ${Number(ev.speakerId.replace('tab_speaker_', '')) + 1}`
                : ev.speakerId.replace(/^speaker_(\d+)$/, (_, n) => `Speaker ${Number(n) + 1}`));
          broadcast(session, {
            type: 'transcript',
            segment: {
              id: segId,
              meetingId,
              speakerId: ev.speakerId,
              speakerName,
              sourceType,
              text: ev.text,
              startTime: ev.startTime,
              endTime: ev.endTime,
              isFinal: false,
              latencyMs,
            },
          });
        }
      });

      candidate.onError((err) => {
        broadcast(session, {
          type: 'error',
          code: 'STT_ERROR',
          message: `${candidate.name}: ${err.message}`,
        });
      });

      try {
        await candidate.connect();
        activeProvider = candidate;
        break;
      } catch {
        // Automatically fall back to next configured STT provider
        await candidate.close().catch(() => {});
      }
    }

    session.providers.set(sourceType, activeProvider);
  };

  await initProvider('microphone');
  await initProvider('tab');

  return session;
}

function broadcast(session: ActiveSession, payload: unknown): void {
  const data = JSON.stringify(payload);
  for (const client of session.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

export function broadcastToMeeting(meetingId: string, payload: unknown): void {
  const session = sessions.get(meetingId);
  if (session) {
    broadcast(session, payload);
  }
}

function detectLiveInsight(segment: {
  id: string;
  speakerName: string;
  text: string;
  startTime: number;
}): {
  id: string;
  kind: 'decision' | 'action' | 'question';
  text: string;
  ownerMissing?: boolean;
  timestamp: number;
  segmentId: string;
} | null {
  const t = segment.text.trim();
  if (!t) return null;

  if (/\b(decided|agreed|let'?s go with|we will|finalize|finalized|approved|lock in|confirmed|launch on|ship on)\b/i.test(t)) {
    return {
      id: crypto.randomUUID(),
      kind: 'decision',
      text: t,
      timestamp: segment.startTime,
      segmentId: segment.id,
    };
  }

  if (
    /\b(will|need to|should|action item|follow up|prepare|send|update|schedule|fix|create|deploy|review|share)\b/i.test(t) &&
    !t.endsWith('?')
  ) {
    const hasOwner = /\b(i will|i'll|i can|i need to)\b/i.test(t);
    return {
      id: crypto.randomUUID(),
      kind: 'action',
      text: t,
      ownerMissing: !hasOwner,
      timestamp: segment.startTime,
      segmentId: segment.id,
    };
  }

  if (t.endsWith('?') || /\b(who will|not sure|tbd|open question)\b/i.test(t)) {
    return {
      id: crypto.randomUUID(),
      kind: 'question',
      text: t,
      timestamp: segment.startTime,
      segmentId: segment.id,
    };
  }

  return null;
}

export async function closeMeetingSession(meetingId: string): Promise<void> {
  const session = sessions.get(meetingId);
  if (!session) return;
  for (const provider of session.providers.values()) {
    await provider.close();
  }
  sessions.delete(meetingId);
}

export function attachWebSocketGateway(server: http.Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const match = url.pathname.match(/^\/ws\/meetings\/([^/]+)$/);
    if (!match) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, match[1]);
    });
  });

  wss.on(
    'connection',
    async (ws: WebSocket, _req: http.IncomingMessage, meetingId: string) => {
      const meeting = getMeeting(meetingId);
      if (!meeting) {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'MEETING_NOT_FOUND',
            message: 'Meeting not found',
          })
        );
        ws.close();
        return;
      }

      const pendingMessages: Array<{ data: WebSocket.RawData; isBinary: boolean }> = [];
      let sessionReady: ActiveSession | null = null;

      const handleIncoming = (data: WebSocket.RawData, isBinary: boolean) => {
        if (!sessionReady) {
          pendingMessages.push({ data, isBinary });
          return;
        }
        const session = sessionReady;
        if (isBinary) {
          const buf = Buffer.isBuffer(data)
            ? data
            : Buffer.from(data as ArrayBuffer);
          // Binary frame format: [1 byte source: 0=mic, 1=tab][8 bytes float64 capturedAtMs][PCM16 payload]
          if (buf.length <= 9) return;
          const sourceType: 'microphone' | 'tab' =
            buf[0] === 1 ? 'tab' : 'microphone';
          const capturedAtMs = buf.readDoubleBE(1);
          const pcm = buf.subarray(9);
          const provider = session.providers.get(sourceType);
          provider?.sendAudio(pcm, capturedAtMs);
          return;
        }

        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'client_transcript') {
            // Hybrid browser SpeechRecognition fallback when no server STT key is configured
            const nowMs = Date.now();
            const capturedAtMs =
              typeof msg.capturedAtMs === 'number' ? msg.capturedAtMs : nowMs - 180;
            const latencyMs = Math.max(40, nowMs - capturedAtMs);
            const sourceType: 'microphone' | 'tab' =
              msg.sourceType === 'tab' ? 'tab' : 'microphone';
            const speakerId = msg.speakerId || 'speaker_0';
            const elapsedSec = Math.max(
              0,
              (nowMs - session.startedAtMs) / 1000
            );
            const startTime =
              typeof msg.startTime === 'number' ? msg.startTime : elapsedSec;
            const endTime =
              typeof msg.endTime === 'number' ? msg.endTime : startTime + 1.5;

            if (msg.isFinal) {
              const saved = addTranscriptSegment({
                id: crypto.randomUUID(),
                meetingId,
                speakerId,
                sourceType,
                text: String(msg.text || '').trim(),
                startTime,
                endTime,
                isFinal: true,
                latencyMs,
              });
              broadcast(session, { type: 'transcript', segment: saved });
              const insight = detectLiveInsight(saved);
              if (insight) {
                broadcast(session, { type: 'live_insight', insight });
              }
            } else {
              const speakers = getSpeakers(meetingId);
              const found = speakers.find((s) => s.speakerId === speakerId);
              broadcast(session, {
                type: 'transcript',
                segment: {
                  id: `interim_${sourceType}_${speakerId}`,
                  meetingId,
                  speakerId,
                  speakerName: found?.displayName || 'Speaker 1',
                  sourceType,
                  text: String(msg.text || '').trim(),
                  startTime,
                  endTime,
                  isFinal: false,
                  latencyMs,
                },
              });
            }
          }
        } catch (err) {
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'BAD_MESSAGE',
              message: err instanceof Error ? err.message : 'Invalid message',
            })
          );
        }
      };

      ws.on('message', (data, isBinary) => {
        handleIncoming(data, isBinary);
      });

      const session = await getOrCreateSession(meetingId, meeting.language);
      sessionReady = session;
      session.clients.add(ws);

      const activeProviderName =
        session.providers.get('microphone')?.name || 'mock';

      ws.send(
        JSON.stringify({
          type: 'connection_status',
          status: 'connected',
          sttProvider: activeProviderName,
        })
      );

      for (const item of pendingMessages) {
        handleIncoming(item.data, item.isBinary);
      }
      pendingMessages.length = 0;

      ws.on('close', () => {
        session.clients.delete(ws);
      });
    }
  );
}
