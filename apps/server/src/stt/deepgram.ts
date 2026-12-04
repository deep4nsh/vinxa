import WebSocket from 'ws';
import { SpeechProvider, STTResultEvent } from './types.js';

export class DeepgramStreamProvider implements SpeechProvider {
  public readonly name = 'deepgram';
  private ws: WebSocket | null = null;
  private transcriptCb: ((event: STTResultEvent) => void) | null = null;
  private errorCb: ((err: Error) => void) | null = null;
  private lastCapturedAtMs: number | undefined;
  private keepAliveTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly apiKey: string,
    private readonly language: string = 'en',
    private readonly sourceType: 'microphone' | 'tab' = 'microphone'
  ) {}

  async connect(): Promise<void> {
    const params = new URLSearchParams({
      model: 'nova-2',
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      diarize: 'true',
      interim_results: 'true',
      punctuate: 'true',
      smart_format: 'true',
      utterance_end_ms: '1000',
      vad_events: 'true',
      language: this.language === 'auto' ? 'multi' : this.language,
    });

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url, {
        headers: { Authorization: `Token ${this.apiKey}` },
      });

      ws.on('open', () => {
        this.ws = ws;
        this.keepAliveTimer = setInterval(() => {
          if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
          }
        }, 8000);
        resolve();
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'Results') {
            const alt = msg.channel?.alternatives?.[0];
            const text = (alt?.transcript || '').trim();
            if (!text) return;

            const words = alt?.words || [];
            const rawSpeaker =
              words.length > 0 && words[0].speaker !== undefined
                ? `speaker_${words[0].speaker}`
                : this.sourceType === 'microphone'
                  ? 'mic_you'
                  : 'speaker_0';

            const startTime =
              typeof msg.start === 'number'
                ? msg.start
                : words[0]?.start ?? 0;
            const endTime =
              typeof msg.duration === 'number'
                ? startTime + msg.duration
                : words[words.length - 1]?.end ?? startTime + 1;

            this.transcriptCb?.({
              text,
              speakerId:
                this.sourceType === 'microphone' && rawSpeaker === 'speaker_0'
                  ? 'speaker_0'
                  : rawSpeaker,
              startTime,
              endTime,
              isFinal: Boolean(msg.is_final),
              capturedAtMs: this.lastCapturedAtMs,
            });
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

      ws.on('close', () => {
        if (this.keepAliveTimer) {
          clearInterval(this.keepAliveTimer);
          this.keepAliveTimer = null;
        }
      });
    });
  }

  sendAudio(pcm16: Buffer, capturedAtMs?: number): void {
    this.lastCapturedAtMs = capturedAtMs;
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(pcm16);
    }
  }

  onTranscript(cb: (event: STTResultEvent) => void): void {
    this.transcriptCb = cb;
  }

  onError(cb: (err: Error) => void): void {
    this.errorCb = cb;
  }

  async close(): Promise<void> {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'CloseStream' }));
        }
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }
}
