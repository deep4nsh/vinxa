import { BotAttendee, BotSession } from '@vinxa/shared';
import { config } from '../config.js';
import {
  createBotSession,
  createMeeting,
  findActiveBotByMeetingUrl,
  getBotSession,
  normalizeMeetingUrl,
  updateBotSession,
} from '../db.js';
import { leavePlaywrightBot, startPlaywrightBot } from './playwright-bot.js';
import { leaveRecallBot, startRecallBot } from './recall-bot.js';

const pendingLaunches = new Map<string, Promise<BotSession>>();

function mergeAttendees(existing: BotAttendee[], incoming: BotAttendee[]): BotAttendee[] {
  const map = new Map<string, BotAttendee>();
  for (const a of existing) {
    if (a.email) map.set(a.email.toLowerCase(), a);
  }
  for (const a of incoming) {
    if (!a.email) continue;
    const key = a.email.toLowerCase();
    const prev = map.get(key);
    map.set(key, {
      email: key,
      name: prev?.name || a.name || null,
      responseStatus: prev?.responseStatus || a.responseStatus,
      organizer: Boolean(prev?.organizer || a.organizer),
    });
  }
  return Array.from(map.values());
}

export async function launchMeetBot(input: {
  meetingUrl: string;
  title?: string;
  language?: string;
  hostEmail?: string | null;
  attendees?: BotAttendee[];
  autoSendReport?: boolean;
  provider?: 'playwright' | 'recall';
}): Promise<BotSession> {
  const normUrl = normalizeMeetingUrl(input.meetingUrl);

  // Deduplicate: ensure only ONE bot ever joins a given meeting URL at a time
  const inFlight = pendingLaunches.get(normUrl);
  if (inFlight) {
    const existing = await inFlight;
    if (input.attendees?.length) {
      return (
        updateBotSession(existing.id, {
          attendees: mergeAttendees(existing.attendees, input.attendees),
        }) || existing
      );
    }
    return existing;
  }

  const active = findActiveBotByMeetingUrl(normUrl);
  if (active) {
    if (input.attendees?.length) {
      return (
        updateBotSession(active.id, {
          attendees: mergeAttendees(active.attendees, input.attendees),
        }) || active
      );
    }
    return active;
  }

  const launchPromise = (async () => {
    const provider: 'playwright' | 'recall' =
      input.provider || (config.recallApiKey ? 'recall' : 'playwright');

    const meeting = createMeeting({
      title: input.title?.trim() || 'Google Meet (Bot)',
      language: input.language || 'en',
      audioSource: 'tab',
    });

    const session = createBotSession({
      meetingId: meeting.id,
      meetingUrl: normUrl,
      title: meeting.title,
      provider,
      autoSendReport: input.autoSendReport ?? true,
      hostEmail: input.hostEmail ?? null,
      attendees: input.attendees || [],
    });

    if (provider === 'recall') {
      if (!config.recallApiKey) {
        throw new Error('RECALL_API_KEY is not configured');
      }
      void startRecallBot({
        botId: session.id,
        meetingId: meeting.id,
        meetingUrl: normUrl,
      });
    } else {
      void startPlaywrightBot({
        botId: session.id,
        meetingId: meeting.id,
        meetingUrl: normUrl,
        language: input.language || 'en',
      });
    }

    return session;
  })();

  pendingLaunches.set(normUrl, launchPromise);
  try {
    return await launchPromise;
  } finally {
    pendingLaunches.delete(normUrl);
  }
}

export async function leaveMeetBot(botId: string): Promise<BotSession | null> {
  const session = getBotSession(botId);
  if (!session) return null;

  if (session.provider === 'recall') {
    await leaveRecallBot(botId);
  } else {
    await leavePlaywrightBot(botId);
  }
  return getBotSession(botId);
}
