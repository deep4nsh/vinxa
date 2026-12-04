import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export const config = {
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  appUrl:
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.CORS_ORIGIN && !process.env.CORS_ORIGIN.includes('localhost')
      ? process.env.CORS_ORIGIN
      : process.env.RENDER
        ? 'https://vinxa-eosin.vercel.app'
        : 'http://localhost:3000'),
  dataDir: path.resolve(__dirname, '../data'),
  recordingsDir: path.resolve(__dirname, '../data/recordings'),
  sttProvider: process.env.STT_PROVIDER || 'auto',
  deepgramApiKey: process.env.DEEPGRAM_API_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  gnaniApiKey: process.env.GNANI_API_KEY || '',
  gnaniSttModel: process.env.GNANI_STT_MODEL || 'prisma-v3.0',
  gnaniLlmModel: process.env.GNANI_LLM_MODEL || 'evon-v3.5',
  gnaniTtsModel: process.env.GNANI_TTS_MODEL || 'timbre-v2.5',
  whisperLiveUrl: process.env.WHISPER_LIVE_URL || '',
  llmProvider: process.env.LLM_PROVIDER || 'auto',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  adaptionApiKey: process.env.ADAPTION_API_KEY || '',
  adaptionModel: process.env.ADAPTION_MODEL || 'stack/gemma-4-31b-it-1',
  adaptionBaseUrl: process.env.ADAPTION_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL || process.env.LLM_BASE_URL || '',
  ollamaModel: process.env.OLLAMA_MODEL || 'llama3.1',
  defaultWebhookUrl: process.env.DEFAULT_WEBHOOK_URL || '',
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  googleRedirectUri:
    process.env.GOOGLE_REDIRECT_URI ||
    `http://localhost:${Number(process.env.PORT || 4000)}/api/auth/google/callback`,
  sessionSecret: process.env.SESSION_SECRET || 'vinxa-dev-session-secret-change-me',
  recallApiKey: process.env.RECALL_API_KEY || '',
  recallRegion: process.env.RECALL_REGION || 'us-west-2',
  recallWebhookSecret: process.env.RECALL_WEBHOOK_SECRET || '',
  botName: process.env.BOT_NAME || 'Escape Bot',
  botHeadless: process.env.BOT_HEADLESS !== 'false',
  botProfileDir: path.resolve(__dirname, '../data/bot-chrome-profile'),
  superAdminEmails: (process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};
