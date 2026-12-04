import crypto from 'node:crypto';
import { BotChatMessage, BotParticipant, BotStatus } from '@vinxa/shared';
import { config } from '../config.js';
import {
  addTranscriptSegment,
  getBotSession,
  getBotSessionByExternalId,
  renameSpeaker,
  updateBotSession,
  updateMeeting,
} from '../db.js';
import { broadcastToMeeting } from '../ws/gateway.js';
import { ensureBotMeetingNotes, sendMeetingReport } from './report.js';

function recallBaseUrl(): string {
  return `https://${config.recallRegion}.recall.ai/api/v1`;
}

export async function startRecallBot(input: {
  botId: string;
  meetingId: string;
  meetingUrl: string;
}): Promise<void> {
  const { botId, meetingId, meetingUrl } = input;
  updateBotSession(botId, { status: 'joining' });

  const res = await fetch(`${recallBaseUrl()}/bot/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Token ${config.recallApiKey}`,
    },
    body: JSON.stringify({
      meeting_url: meetingUrl,
      bot_name: config.botName,
      recording_config: {
        transcript: { provider: { meeting_captions: {} } },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    updateBotSession(botId, {
      status: 'failed',
      error: `Recall.ai error (${res.status}): ${errText.slice(0, 200)}`,
      endedAt: new Date().toISOString(),
    });
    updateMeeting(meetingId, { status: 'failed', endedAt: new Date().toISOString() });
    return;
  }

  const data = (await res.json()) as { id: string };
  updateBotSession(botId, { externalBotId: data.id, status: 'waiting_room' });
}

export async function leaveRecallBot(botId: string): Promise<void> {
  const session = getBotSession(botId);
  if (!session) return;

  if (session.externalBotId && config.recallApiKey) {
    await fetch(`${recallBaseUrl()}/bot/${session.externalBotId}/leave_call/`, {
      method: 'POST',
      headers: { Authorization: `Token ${config.recallApiKey}` },
    }).catch(() => {});
  }

  const nowIso = new Date().toISOString();
  const durationSec = Math.max(
    1,
    Math.round((Date.now() - new Date(session.createdAt).getTime()) / 1000)
  );
  updateMeeting(session.meetingId, {
    status: 'completed',
    endedAt: nowIso,
    durationSec,
  });
  updateBotSession(botId, { status: 'completed', endedAt: nowIso });

  await ensureBotMeetingNotes(session.meetingId).catch(() => {});
  if (session.autoSendReport && session.attendees.length > 0) {
    await sendMeetingReport({ botId }).catch(() => {});
  }
}

export async function handleRecallWebhook(payload: {
  event?: string;
  data?: {
    bot?: { id?: string };
    data?: {
      code?: string;
      participant?: { name?: string; email?: string };
      words?: Array<{ text?: string; start_timestamp?: { relative?: number }; end_timestamp?: { relative?: number } }>;
      text?: string;
    };
  };
}): Promise<void> {
  const externalBotId = payload.data?.bot?.id;
  if (!externalBotId) return;
  const session = getBotSessionByExternalId(externalBotId);
  if (!session) return;

  const event = payload.event || '';
  const inner = payload.data?.data;

  if (event === 'bot.status_change' && inner?.code) {
    const map: Record<string, BotStatus> = {
      joining_call: 'joining',
      in_waiting_room: 'waiting_room',
      in_call_not_recording: 'in_call',
      in_call_recording: 'in_call',
      call_ended: 'completed',
      done: 'completed',
      fatal: 'failed',
    };
    const nextStatus = map[inner.code];
    if (nextStatus) {
      updateBotSession(session.id, { status: nextStatus });
      if (nextStatus === 'completed') {
        await leaveRecallBot(session.id);
      }
    }
    return;
  }

  if (event === 'participant_events.join' && inner?.participant?.name) {
    const name = inner.participant.name;
    const participants: BotParticipant[] = [...session.participants];
    if (!participants.some((p) => p.name === name)) {
      participants.push({
        name,
        joinedAt: new Date().toISOString(),
        leftAt: null,
        email: inner.participant.email || null,
      });
      updateBotSession(session.id, { participants });
    }
    const speakerId = `meet_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    renameSpeaker(session.meetingId, speakerId, name);
    return;
  }

  if (event === 'participant_events.leave' && inner?.participant?.name) {
    const name = inner.participant.name;
    const participants = session.participants.map((p) =>
      p.name === name ? { ...p, leftAt: new Date().toISOString() } : p
    );
    updateBotSession(session.id, { participants });
    return;
  }

  if (event === 'participant_events.chat_message' && inner?.text) {
    const chatMessages: BotChatMessage[] = [
      ...session.chatMessages,
      {
        id: crypto.randomUUID(),
        sender: inner.participant?.name || 'Participant',
        text: inner.text,
        timestamp: new Date().toISOString(),
      },
    ];
    updateBotSession(session.id, { chatMessages });
    return;
  }

  if (event === 'transcript.data' && inner?.words?.length) {
    const text = inner.words
      .map((w) => w.text || '')
      .join(' ')
      .trim();
    if (!text) return;
    const speakerName = inner.participant?.name || 'Participant';
    const speakerId = `meet_${speakerName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    renameSpeaker(session.meetingId, speakerId, speakerName);
    const startTime = inner.words[0]?.start_timestamp?.relative ?? 0;
    const endTime = inner.words[inner.words.length - 1]?.end_timestamp?.relative ?? startTime + 1;
    const saved = addTranscriptSegment({
      id: crypto.randomUUID(),
      meetingId: session.meetingId,
      speakerId,
      sourceType: 'tab',
      text,
      startTime,
      endTime,
      isFinal: true,
    });
    broadcastToMeeting(session.meetingId, { type: 'transcript', segment: saved });
  }
}
