import { z } from 'zod';

export const AudioSourceModeSchema = z.enum(['microphone', 'tab', 'both']);
export type AudioSourceMode = z.infer<typeof AudioSourceModeSchema>;

export const MeetingStatusSchema = z.enum([
  'recording',
  'processing',
  'completed',
  'failed',
]);
export type MeetingStatus = z.infer<typeof MeetingStatusSchema>;

export const TranscriptSegmentSchema = z.object({
  id: z.string(),
  meetingId: z.string(),
  speakerId: z.string(),
  speakerName: z.string(),
  sourceType: z.enum(['microphone', 'tab']),
  text: z.string(),
  startTime: z.number(),
  endTime: z.number(),
  isFinal: z.boolean(),
  latencyMs: z.number().optional(),
});
export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

export const DecisionSchema = z.object({
  id: z.string(),
  text: z.string(),
  evidenceIds: z.array(z.string()),
  timestamp: z.number().nullable().optional(),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const ActionItemSchema = z.object({
  id: z.string(),
  task: z.string(),
  owner: z.string().nullable(),
  deadline: z.string().nullable(),
  completed: z.boolean().default(false),
  evidenceIds: z.array(z.string()),
  timestamp: z.number().nullable().optional(),
});
export type ActionItem = z.infer<typeof ActionItemSchema>;

export const UnresolvedQuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  evidenceIds: z.array(z.string()),
  timestamp: z.number().nullable().optional(),
});
export type UnresolvedQuestion = z.infer<typeof UnresolvedQuestionSchema>;

export const HighlightSchema = z.object({
  id: z.string(),
  meetingId: z.string(),
  title: z.string(),
  timestamp: z.number(),
  segmentId: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type Highlight = z.infer<typeof HighlightSchema>;

export const MeetingNotesSchema = z.object({
  summary: z.string(),
  discussionPoints: z.array(z.string()),
  decisions: z.array(DecisionSchema),
  actionItems: z.array(ActionItemSchema),
  unresolvedQuestions: z.array(UnresolvedQuestionSchema),
});
export type MeetingNotes = z.infer<typeof MeetingNotesSchema>;

// LLM raw output schema (before IDs/timestamps are enriched & validated)
export const RawLLMNotesSchema = z.object({
  summary: z.string(),
  discussionPoints: z.array(z.string()).default([]),
  decisions: z
    .array(
      z.object({
        text: z.string(),
        evidenceIds: z.array(z.string()).default([]),
      })
    )
    .default([]),
  actionItems: z
    .array(
      z.object({
        task: z.string(),
        owner: z.string().nullable().default(null),
        deadline: z.string().nullable().default(null),
        evidenceIds: z.array(z.string()).default([]),
      })
    )
    .default([]),
  unresolvedQuestions: z
    .array(
      z.object({
        question: z.string(),
        evidenceIds: z.array(z.string()).default([]),
      })
    )
    .default([]),
});
export type RawLLMNotes = z.infer<typeof RawLLMNotesSchema>;

export interface Speaker {
  speakerId: string;
  displayName: string;
  sourceType: 'microphone' | 'tab';
}

export interface Meeting {
  id: string;
  title: string;
  agenda: string | null;
  language: string;
  audioSource: AudioSourceMode;
  status: MeetingStatus;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  audioUrl: string | null;
  notes: MeetingNotes | null;
  shareToken: string | null;
  speakers: Speaker[];
  highlights: Highlight[];
}

export interface MeetingDetail extends Meeting {
  segments: TranscriptSegment[];
}

export interface QAResponse {
  answer: string;
  citations: Array<{
    meetingId: string;
    meetingTitle: string;
    segmentId: string;
    speakerName: string;
    timestamp: number;
    text: string;
  }>;
}

export const BotStatusSchema = z.enum([
  'starting',
  'joining',
  'waiting_room',
  'in_call',
  'leaving',
  'completed',
  'failed',
]);
export type BotStatus = z.infer<typeof BotStatusSchema>;

export interface BotAttendee {
  email: string;
  name: string | null;
  responseStatus?: string;
  organizer?: boolean;
}

export interface BotParticipant {
  name: string;
  joinedAt: string;
  leftAt?: string | null;
  isSpeaking?: boolean;
  email?: string | null;
}

export interface BotChatMessage {
  id: string;
  sender: string;
  text: string;
  timestamp: string;
}

export interface BotSession {
  id: string;
  meetingId: string;
  meetingUrl: string;
  title: string;
  provider: 'playwright' | 'recall';
  externalBotId: string | null;
  status: BotStatus;
  autoSendReport: boolean;
  hostEmail: string | null;
  attendees: BotAttendee[];
  participants: BotParticipant[];
  chatMessages: BotChatMessage[];
  reportSentAt: string | null;
  error: string | null;
  createdAt: string;
  endedAt: string | null;
}

export interface SuperAdmin {
  id: string;
  email: string;
  name: string | null;
  addedBy: string | null;
  autoEmailAll: boolean;
  createdAt: string;
}

export interface AdminMeetingEntry {
  meeting: Meeting;
  segmentCount: number;
  botSession: BotSession | null;
}
