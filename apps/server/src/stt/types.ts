export interface STTResultEvent {
  text: string;
  speakerId: string;
  startTime: number;
  endTime: number;
  isFinal: boolean;
  capturedAtMs?: number;
}

export interface SpeechProvider {
  readonly name: string;
  connect(): Promise<void>;
  sendAudio(pcm16: Buffer, capturedAtMs?: number): void;
  onTranscript(cb: (event: STTResultEvent) => void): void;
  onError(cb: (err: Error) => void): void;
  close(): Promise<void>;
}
