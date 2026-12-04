import { SpeechProvider, STTResultEvent } from './types.js';

/**
 * Fallback provider when no cloud STT API key is configured.
 * Accepts audio frames silently (so browser Web Speech API or Demo Simulator
 * can supply live transcripts without crashing the audio pipeline).
 */
export class MockStreamProvider implements SpeechProvider {
  public readonly name = 'mock';
  private transcriptCb: ((event: STTResultEvent) => void) | null = null;
  private errorCb: ((err: Error) => void) | null = null;

  async connect(): Promise<void> {
    // No-op
  }

  sendAudio(_pcm16: Buffer, _capturedAtMs?: number): void {
    // Audio is still recorded by MediaRecorder on client & uploaded on stop
  }

  onTranscript(cb: (event: STTResultEvent) => void): void {
    this.transcriptCb = cb;
  }

  onError(cb: (err: Error) => void): void {
    this.errorCb = cb;
  }

  async close(): Promise<void> {
    // No-op
  }
}
