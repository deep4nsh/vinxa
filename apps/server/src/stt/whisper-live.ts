import crypto from 'node:crypto';
import WebSocket from 'ws';
import { SpeechProvider, STTResultEvent } from './types.js';

/**
 * Streaming adapter for self-hosted Collabora/WhisperLive WebSocket servers.
 * Expects 16 kHz PCM16 input and converts to Float32Array frames for WhisperLive.
 */
export class WhisperLiveProvider implements SpeechProvider {
  public readonly name = 'whisperlive';
  private ws: WebSocket | null = null;
  private transcriptCb: ((event: STTResultEvent) => void) | null = null;
  private errorCb: ((err: Error) => void) | null = null;
  private lastCapturedAtMs: number | undefined;
  private emittedCount = 0;

  constructor(
    private readonly url: string,
    private readonly language: string = 'en',
    private readonly sourceType: 'microphone' | 'tab' = 'microphone'
  ) {}

  async connect(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.url);
      ws.on('open', () => {
        this.ws = ws;
        ws.send(
          JSON.stringify({
            uid: crypto.randomUUID(),
            language: this.language === 'auto' ? null : this.language,
            task: 'transcribe',
            model: 'small',
            use_vad: true,
          })
        );
        resolve();
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            segments?: Array<{
              start?: string | number;
              end?: string | number;
              text?: string;
              completed?: boolean;
            }>;
          };
          if (!Array.isArray(msg.segments)) return;

          const speakerId =
            this.sourceType === 'microphone' ? 'mic_you' : 'speaker_0';

          for (let i = this.emittedCount; i < msg.segments.length; i++) {
            const seg = msg.segments[i];
            const text = (seg.text || '').trim();
            if (!text) continue;
            const startTime = Number(seg.start || 0);
            const endTime = Number(seg.end || startTime + 1);
            const isFinal = Boolean(seg.completed);

            this.transcriptCb?.({
              text,
              speakerId,
              startTime,
              endTime,
              isFinal,
              capturedAtMs: this.lastCapturedAtMs,
            });

            if (isFinal) {
              this.emittedCount = i + 1;
            }
          }
        } catch (err) {
          this.errorCb?.(err instanceof Error ? err : new Error(String(err)));
        }
      });

      ws.on('error', (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        this.errorCb?.(error);
        reject(error);
      });
    });
  }

  sendAudio(pcm16: Buffer, capturedAtMs?: number): void {
    this.lastCapturedAtMs = capturedAtMs;
    if (this.ws?.readyState !== WebSocket.OPEN) return;

    const samples = Math.floor(pcm16.length / 2);
    const float32 = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      float32[i] = pcm16.readInt16LE(i * 2) / 32768;
    }
    this.ws.send(Buffer.from(float32.buffer));
  }

  onTranscript(cb: (event: STTResultEvent) => void): void {
    this.transcriptCb = cb;
  }

  onError(cb: (err: Error) => void): void {
    this.errorCb = cb;
  }

  async close(): Promise<void> {
    if (this.ws) {
      try {
        this.ws.send('END_OF_AUDIO');
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}
