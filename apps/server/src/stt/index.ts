import { config } from '../config.js';
import { DeepgramStreamProvider } from './deepgram.js';
import { MockStreamProvider } from './mock.js';
import { WhisperLiveProvider } from './whisper-live.js';
import { SpeechProvider } from './types.js';

export function createSpeechProvider(
  language: string,
  sourceType: 'microphone' | 'tab'
): SpeechProvider {
  const mode = config.sttProvider;
  if ((mode === 'auto' || mode === 'deepgram') && config.deepgramApiKey) {
    return new DeepgramStreamProvider(config.deepgramApiKey, language, sourceType);
  }
  if ((mode === 'auto' || mode === 'whisperlive') && config.whisperLiveUrl) {
    return new WhisperLiveProvider(config.whisperLiveUrl, language, sourceType);
  }
  return new MockStreamProvider();
}

export * from './types.js';
