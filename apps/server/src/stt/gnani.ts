import { SpeechProvider, STTResultEvent } from './types.js';

function pcm16ToWav(pcm16: Buffer, sampleRate = 16000): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm16.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm16.length, 40);
  return Buffer.concat([header, pcm16]);
}

function hasVoiceEnergy(pcm16: Buffer): boolean {
  let sumSq = 0;
  const samples = Math.floor(pcm16.length / 2);
  if (samples === 0) return false;
  for (let i = 0; i < samples; i++) {
    const s = pcm16.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples) > 0.008;
}

function mapLanguageCode(lang: string): string {
  if (!lang || lang === 'auto') return 'indic-auto';
  if (lang === 'en') return 'en-IN';
  if (lang === 'hi') return 'hi-IN';
  return lang;
}

// Gnani enforces 1 concurrent request per API key; serialize all Gnani calls
let gnaniMutex: Promise<void> = Promise.resolve();
export function enqueueGnaniRequest<T>(fn: () => Promise<T>): Promise<T> {
  const next = gnaniMutex.then(fn, fn);
  gnaniMutex = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * Gnani Vachana Prisma v3.0 Speech-to-Text adapter.
 */
export class GnaniSTTProvider implements SpeechProvider {
  public readonly name = 'gnani-prisma-v3';
  private transcriptCb: ((event: STTResultEvent) => void) | null = null;
  private errorCb: ((err: Error) => void) | null = null;
  private chunks: Buffer[] = [];
  private bufferedBytes = 0;
  private timer: NodeJS.Timeout | null = null;
  private startedAtMs = Date.now();
  private lastCapturedAtMs: number | undefined;
  private flushing = false;
  private readonly targetBytes = 48000; // 1.5s @ 16kHz PCM16

  constructor(
    private readonly apiKey: string,
    private readonly model: string = 'prisma-v3.0',
    private readonly language: string = 'en',
    private readonly sourceType: 'microphone' | 'tab' = 'microphone'
  ) {}

  async connect(): Promise<void> {
    this.startedAtMs = Date.now();
    this.timer = setInterval(() => {
      void this.flush();
    }, 1500);
  }

  sendAudio(pcm16: Buffer, capturedAtMs?: number): void {
    this.lastCapturedAtMs = capturedAtMs;
    this.chunks.push(pcm16);
    this.bufferedBytes += pcm16.length;
    if (this.bufferedBytes >= this.targetBytes) {
      void this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.bufferedBytes < 8000) return;
    this.flushing = true;

    const pcm = Buffer.concat(this.chunks);
    this.chunks = [];
    this.bufferedBytes = 0;

    if (!hasVoiceEnergy(pcm)) {
      this.flushing = false;
      return;
    }

    const endSec = (Date.now() - this.startedAtMs) / 1000;
    const durationSec = pcm.length / 32000;
    const startSec = Math.max(0, endSec - durationSec);

    try {
      const wav = pcm16ToWav(pcm, 16000);
      const data = await enqueueGnaniRequest(async () => {
        const form = new FormData();
        form.append(
          'audio_file',
          new Blob([new Uint8Array(wav)], { type: 'audio/wav' }),
          'chunk.wav'
        );
        form.append('model', this.model);
        form.append('language_code', mapLanguageCode(this.language));

        const res = await fetch('https://api.vachana.ai/stt/v3', {
          method: 'POST',
          headers: { 'X-API-Key-ID': this.apiKey },
          body: form,
        });
        if (!res.ok) {
          throw new Error(`Gnani STT ${res.status}: ${await res.text()}`);
        }
        return (await res.json()) as { transcript?: string };
      });

      const text = (data.transcript || '').trim();
      if (text) {
        this.transcriptCb?.({
          text,
          speakerId: this.sourceType === 'microphone' ? 'mic_you' : 'tab_speaker_0',
          startTime: startSec,
          endTime: endSec,
          isFinal: true,
          capturedAtMs: this.lastCapturedAtMs,
        });
      }
    } catch (err) {
      this.errorCb?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.flushing = false;
    }
  }

  onTranscript(cb: (event: STTResultEvent) => void): void {
    this.transcriptCb = cb;
  }

  onError(cb: (err: Error) => void): void {
    this.errorCb = cb;
  }

  async close(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.flush();
  }
}
