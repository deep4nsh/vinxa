import { config } from '../config.js';
import { DeepgramStreamProvider } from './deepgram.js';
import { GroqWhisperProvider } from './groq-whisper.js';
import { MockStreamProvider } from './mock.js';
import { WhisperLiveProvider } from './whisper-live.js';
import { SpeechProvider } from './types.js';

export function createSpeechProviderChain(
  language: string,
  sourceType: 'microphone' | 'tab'
): SpeechProvider[] {
  const mode = config.sttProvider;
  const chain: SpeechProvider[] = [];

  if (mode === 'groq') {
    if (config.groqApiKey) chain.push(new GroqWhisperProvider(config.groqApiKey, language, sourceType));
    if (config.deepgramApiKey) chain.push(new DeepgramStreamProvider(config.deepgramApiKey, language, sourceType));
  } else {
    if ((mode === 'auto' || mode === 'deepgram') && config.deepgramApiKey) {
      chain.push(new DeepgramStreamProvider(config.deepgramApiKey, language, sourceType));
    }
    if ((mode === 'auto' || mode === 'groq') && config.groqApiKey) {
      chain.push(new GroqWhisperProvider(config.groqApiKey, language, sourceType));
    }
  }

  if ((mode === 'auto' || mode === 'whisperlive') && config.whisperLiveUrl) {
    chain.push(new WhisperLiveProvider(config.whisperLiveUrl, language, sourceType));
  }

  chain.push(new MockStreamProvider());
  return chain;
}

export function createSpeechProvider(
  language: string,
  sourceType: 'microphone' | 'tab'
): SpeechProvider {
  return createSpeechProviderChain(language, sourceType)[0];
}

export * from './types.js';
