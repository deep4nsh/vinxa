import { config } from '../config.js';
import { DeepgramStreamProvider } from './deepgram.js';
import { GroqWhisperProvider } from './groq-whisper.js';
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
  if ((mode === 'auto' || mode === 'groq') && config.groqApiKey) {
    return new GroqWhisperProvider(config.groqApiKey, language, sourceType);
  }
  if ((mode === 'auto' || mode === 'whisperlive') && config.whisperLiveUrl) {
    return new WhisperLiveProvider(config.whisperLiveUrl, language, sourceType);
  }
  return new MockStreamProvider();
}

export * from './types.js';
