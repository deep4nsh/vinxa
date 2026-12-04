import { SpeechProvider, STTResultEvent } from './types.js';

function pcm16ToWav(pcm16: Buffer, sampleRate = 16000): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm16.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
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
  const rms = Math.sqrt(sumSq / samples);
  return rms > 0.008;
}

/**
 * Low-latency Groq Whisper Large v3 Turbo adapter.
 * Buffers ~1.6s of 16kHz PCM16 audio and skips silent frames via RMS gate.
 */
export class GroqWhisperProvider implements SpeechProvider {
  public readonly name = 'groq-whisper-v3-turbo';
  private transcriptCb: ((event: STTResultEvent) => void) | null = null;
  private errorCb: ((err: Error) => void) | null = null;
  private chunks: Buffer[] = [];
  private bufferedBytes = 0;
  private timer: NodeJS.Timeout | null = null;
  private startedAtMs = Date.now();
  private lastCapturedAtMs: number | undefined;
  private flushing = false;

  // 1.6s at 16kHz * 2 bytes = 51200 bytes
  private readonly targetBytes = 51200;

  constructor(
    private readonly apiKey: string,
    private readonly language: string = 'en',
    private readonly sourceType: 'microphone' | 'tab' = 'microphone'
  ) {}

  async connect(): Promise<void> {
    this.startedAtMs = Date.now();
    this.timer = setInterval(() => {
      void this.flush();
    }, 1600);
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
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(wav)], { type: 'audio/wav' }),
        'chunk.wav'
      );
      form.append('model', 'whisper-large-v3-turbo');
      form.append('response_format', 'json');
      if (this.language && this.language !== 'auto') {
        form.append('language', this.language.split('-')[0]);
      }

      const res = await fetch(
        'https://api.groq.com/openai/v1/audio/transcriptions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.apiKey}` },
          body: form,
        }
      );

      if (!res.ok) {
        throw new Error(`Groq Whisper ${res.status}: ${await res.text()}`);
      }

      const data = (await res.json()) as { text?: string };
      const text = (data.text || '').trim();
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
