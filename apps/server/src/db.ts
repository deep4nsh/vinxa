import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ActionItem,
  AdminMeetingEntry,
  AudioSourceMode,
  BotAttendee,
  BotChatMessage,
  BotParticipant,
  BotSession,
  BotStatus,
  Highlight,
  Meeting,
  MeetingDetail,
  MeetingNotes,
  MeetingStatus,
  Speaker,
  SuperAdmin,
  TranscriptSegment,
} from '@vinxa/shared';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.recordingsDir, { recursive: true });

const dbPath = path.join(config.dataDir, 'vinxa.db');
export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    agenda TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    audio_source TEXT NOT NULL DEFAULT 'microphone',
    status TEXT NOT NULL DEFAULT 'recording',
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    audio_path TEXT,
    notes_json TEXT,
    share_token TEXT UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS speakers (
    meeting_id TEXT NOT NULL,
    speaker_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'microphone',
    PRIMARY KEY (meeting_id, speaker_id),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transcript_segments (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    speaker_id TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'microphone',
    text TEXT NOT NULL,
    start_time REAL NOT NULL,
    end_time REAL NOT NULL,
    is_final INTEGER NOT NULL DEFAULT 1,
    latency_ms REAL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS highlights (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    title TEXT NOT NULL,
    timestamp REAL NOT NULL,
    segment_id TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS bot_sessions (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    meeting_url TEXT NOT NULL,
    title TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'playwright',
    external_bot_id TEXT,
    status TEXT NOT NULL DEFAULT 'starting',
    auto_send_report INTEGER NOT NULL DEFAULT 1,
    host_email TEXT,
    attendees_json TEXT NOT NULL DEFAULT '[]',
    participants_json TEXT NOT NULL DEFAULT '[]',
    chat_json TEXT NOT NULL DEFAULT '[]',
    report_sent_at TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    ended_at TEXT,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS super_admins (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT,
    added_by TEXT,
    auto_email_all INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auto_joined_events (
    event_key TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_segments_meeting ON transcript_segments(meeting_id, start_time);
  CREATE INDEX IF NOT EXISTS idx_highlights_meeting ON highlights(meeting_id, timestamp);
  CREATE INDEX IF NOT EXISTS idx_meetings_share ON meetings(share_token);
  CREATE INDEX IF NOT EXISTS idx_bot_sessions_meeting ON bot_sessions(meeting_id);
`);

try {
  db.exec(`ALTER TABLE bot_sessions ADD COLUMN host_email TEXT`);
} catch {
  // Column already exists
}

for (const email of config.superAdminEmails) {
  db.prepare(
    `INSERT OR IGNORE INTO super_admins (id, email, name, added_by, auto_email_all, created_at) VALUES (?, ?, ?, 'env', 1, ?)`
  ).run(crypto.randomUUID(), email, null, new Date().toISOString());
}

interface MeetingRow {
  id: string;
  title: string;
  agenda: string | null;
  language: string;
  audio_source: AudioSourceMode;
  status: MeetingStatus;
  started_at: string;
  ended_at: string | null;
  duration_sec: number;
  audio_path: string | null;
  notes_json: string | null;
  share_token: string | null;
}

function mapMeetingRow(row: MeetingRow): Meeting {
  const speakers = getSpeakers(row.id);
  const highlights = getHighlights(row.id);
  return {
    id: row.id,
    title: row.title,
    agenda: row.agenda,
    language: row.language,
    audioSource: row.audio_source,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSec: row.duration_sec,
    audioUrl: row.audio_path ? `/api/meetings/${row.id}/audio` : null,
    notes: row.notes_json ? (JSON.parse(row.notes_json) as MeetingNotes) : null,
    shareToken: row.share_token,
    speakers,
    highlights,
  };
}

export function createMeeting(input: {
  title: string;
  agenda?: string | null;
  language?: string;
  audioSource: AudioSourceMode;
}): Meeting {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO meetings (id, title, agenda, language, audio_source, status, started_at, duration_sec, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'recording', ?, 0, ?, ?)
  `);
  stmt.run(
    id,
    input.title,
    input.agenda ?? null,
    input.language || 'en',
    input.audioSource,
    now,
    now,
    now
  );
  return getMeeting(id)!;
}

export function listMeetings(search?: string): Meeting[] {
  let rows: MeetingRow[];
  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    rows = db
      .prepare(
        `
        SELECT DISTINCT m.* FROM meetings m
        LEFT JOIN transcript_segments s ON s.meeting_id = m.id
        LEFT JOIN speakers sp ON sp.meeting_id = m.id
        WHERE m.title LIKE ? OR COALESCE(m.agenda, '') LIKE ? OR COALESCE(s.text, '') LIKE ? OR COALESCE(sp.display_name, '') LIKE ?
        ORDER BY m.started_at DESC
        `
      )
      .all(q, q, q, q) as unknown as MeetingRow[];
  } else {
    rows = db
      .prepare(`SELECT * FROM meetings ORDER BY started_at DESC`)
      .all() as unknown as MeetingRow[];
  }
  return rows.map(mapMeetingRow);
}

export function getMeeting(id: string): Meeting | null {
  const row = db
    .prepare(`SELECT * FROM meetings WHERE id = ?`)
    .get(id) as unknown as MeetingRow | undefined;
  return row ? mapMeetingRow(row) : null;
}

export function getMeetingDetail(id: string): MeetingDetail | null {
  const meeting = getMeeting(id);
  if (!meeting) return null;
  const segments = getSegments(id);
  return { ...meeting, segments };
}

export function getMeetingByShareToken(token: string): MeetingDetail | null {
  const row = db
    .prepare(`SELECT * FROM meetings WHERE share_token = ?`)
    .get(token) as unknown as MeetingRow | undefined;
  if (!row) return null;
  const meeting = mapMeetingRow(row);
  const segments = getSegments(meeting.id);
  return { ...meeting, segments };
}

export function updateMeeting(
  id: string,
  patch: Partial<{
    title: string;
    agenda: string | null;
    status: MeetingStatus;
    endedAt: string | null;
    durationSec: number;
    audioPath: string | null;
    notes: MeetingNotes | null;
    shareToken: string | null;
  }>
): Meeting | null {
  const sets: string[] = [];
  const values: Array<string | number | null> = [];

  if (patch.title !== undefined) {
    sets.push('title = ?');
    values.push(patch.title);
  }
  if (patch.agenda !== undefined) {
    sets.push('agenda = ?');
    values.push(patch.agenda);
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    values.push(patch.status);
  }
  if (patch.endedAt !== undefined) {
    sets.push('ended_at = ?');
    values.push(patch.endedAt);
  }
  if (patch.durationSec !== undefined) {
    sets.push('duration_sec = ?');
    values.push(patch.durationSec);
  }
  if (patch.audioPath !== undefined) {
    sets.push('audio_path = ?');
    values.push(patch.audioPath);
  }
  if (patch.notes !== undefined) {
    sets.push('notes_json = ?');
    values.push(patch.notes ? JSON.stringify(patch.notes) : null);
  }
  if (patch.shareToken !== undefined) {
    sets.push('share_token = ?');
    values.push(patch.shareToken);
  }

  if (sets.length === 0) return getMeeting(id);
  sets.push('updated_at = ?');
  values.push(new Date().toISOString());
  values.push(id);

  db.prepare(`UPDATE meetings SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getMeeting(id);
}

export function getMeetingAudioPath(id: string): string | null {
  const row = db
    .prepare(`SELECT audio_path FROM meetings WHERE id = ?`)
    .get(id) as unknown as { audio_path: string | null } | undefined;
  return row?.audio_path ?? null;
}

export function deleteMeeting(id: string): boolean {
  const audioPath = getMeetingAudioPath(id);
  const result = db.prepare(`DELETE FROM meetings WHERE id = ?`).run(id);
  if (audioPath && fs.existsSync(audioPath)) {
    try {
      fs.unlinkSync(audioPath);
    } catch {
      // Ignore cleanup error
    }
  }
  return result.changes > 0;
}

export function ensureSpeaker(
  meetingId: string,
  speakerId: string,
  defaultName: string,
  sourceType: 'microphone' | 'tab'
): Speaker {
  const existing = db
    .prepare(
      `SELECT speaker_id, display_name, source_type FROM speakers WHERE meeting_id = ? AND speaker_id = ?`
    )
    .get(meetingId, speakerId) as
    | { speaker_id: string; display_name: string; source_type: 'microphone' | 'tab' }
    | undefined;

  if (existing) {
    return {
      speakerId: existing.speaker_id,
      displayName: existing.display_name,
      sourceType: existing.source_type,
    };
  }

  db.prepare(
    `INSERT OR IGNORE INTO speakers (meeting_id, speaker_id, display_name, source_type) VALUES (?, ?, ?, ?)`
  ).run(meetingId, speakerId, defaultName, sourceType);

  return { speakerId, displayName: defaultName, sourceType };
}

export function getSpeakers(meetingId: string): Speaker[] {
  const rows = db
    .prepare(`SELECT speaker_id, display_name, source_type FROM speakers WHERE meeting_id = ?`)
    .all(meetingId) as unknown as Array<{
    speaker_id: string;
    display_name: string;
    source_type: 'microphone' | 'tab';
  }>;
  return rows.map((r) => ({
    speakerId: r.speaker_id,
    displayName: r.display_name,
    sourceType: r.source_type,
  }));
}

export function renameSpeaker(
  meetingId: string,
  speakerId: string,
  displayName: string
): Speaker[] {
  db.prepare(
    `UPDATE speakers SET display_name = ? WHERE meeting_id = ? AND speaker_id = ?`
  ).run(displayName, meetingId, speakerId);
  return getSpeakers(meetingId);
}

export function addTranscriptSegment(segment: Omit<TranscriptSegment, 'speakerName'>): TranscriptSegment {
  const defaultName =
    segment.speakerId === 'mic_you'
      ? 'You'
      : segment.speakerId.startsWith('tab_speaker_')
        ? `Remote ${Number(segment.speakerId.replace('tab_speaker_', '')) + 1}`
        : segment.speakerId.replace(/^speaker_(\d+)$/, (_, n) => `Speaker ${Number(n) + 1}`);

  const speaker = ensureSpeaker(
    segment.meetingId,
    segment.speakerId,
    defaultName,
    segment.sourceType
  );

  db.prepare(
    `
    INSERT INTO transcript_segments (id, meeting_id, speaker_id, source_type, text, start_time, end_time, is_final, latency_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
  ).run(
    segment.id,
    segment.meetingId,
    segment.speakerId,
    segment.sourceType,
    segment.text,
    segment.startTime,
    segment.endTime,
    segment.isFinal ? 1 : 0,
    segment.latencyMs ?? null,
    new Date().toISOString()
  );

  return {
    ...segment,
    speakerName: speaker.displayName,
  };
}

export function getSegments(meetingId: string): TranscriptSegment[] {
  const rows = db
    .prepare(
      `
      SELECT s.*, COALESCE(sp.display_name, s.speaker_id) AS speaker_name
      FROM transcript_segments s
      LEFT JOIN speakers sp ON sp.meeting_id = s.meeting_id AND sp.speaker_id = s.speaker_id
      WHERE s.meeting_id = ?
      ORDER BY s.start_time ASC, s.created_at ASC
      `
    )
    .all(meetingId) as unknown as Array<{
    id: string;
    meeting_id: string;
    speaker_id: string;
    speaker_name: string;
    source_type: 'microphone' | 'tab';
    text: string;
    start_time: number;
    end_time: number;
    is_final: number;
    latency_ms: number | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    meetingId: r.meeting_id,
    speakerId: r.speaker_id,
    speakerName: r.speaker_name,
    sourceType: r.source_type,
    text: r.text,
    startTime: r.start_time,
    endTime: r.end_time,
    isFinal: r.is_final === 1,
    latencyMs: r.latency_ms ?? undefined,
  }));
}

export function addHighlight(input: {
  meetingId: string;
  title: string;
  timestamp: number;
  segmentId?: string | null;
}): Highlight {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO highlights (id, meeting_id, title, timestamp, segment_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, input.meetingId, input.title, input.timestamp, input.segmentId ?? null, createdAt);
  return {
    id,
    meetingId: input.meetingId,
    title: input.title,
    timestamp: input.timestamp,
    segmentId: input.segmentId ?? null,
    createdAt,
  };
}

export function getHighlights(meetingId: string): Highlight[] {
  const rows = db
    .prepare(`SELECT * FROM highlights WHERE meeting_id = ? ORDER BY timestamp ASC`)
    .all(meetingId) as unknown as Array<{
    id: string;
    meeting_id: string;
    title: string;
    timestamp: number;
    segment_id: string | null;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    meetingId: r.meeting_id,
    title: r.title,
    timestamp: r.timestamp,
    segmentId: r.segment_id,
    createdAt: r.created_at,
  }));
}

export function updateActionItem(
  meetingId: string,
  actionId: string,
  patch: Partial<Pick<ActionItem, 'owner' | 'deadline' | 'completed' | 'task'>>
): MeetingNotes | null {
  const meeting = getMeeting(meetingId);
  if (!meeting?.notes) return null;

  const updated: MeetingNotes = {
    ...meeting.notes,
    actionItems: meeting.notes.actionItems.map((item) =>
      item.id === actionId ? { ...item, ...patch } : item
    ),
  };

  updateMeeting(meetingId, { notes: updated });
  return updated;
}

export function searchAllSegments(query: string, limit = 25): Array<{
  meetingId: string;
  meetingTitle: string;
  segmentId: string;
  speakerName: string;
  timestamp: number;
  text: string;
}> {
  const terms = query
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);

  if (terms.length === 0) {
    const rows = db
      .prepare(
        `
        SELECT s.id AS segment_id, s.meeting_id, m.title AS meeting_title,
               COALESCE(sp.display_name, s.speaker_id) AS speaker_name,
               s.start_time, s.text
        FROM transcript_segments s
        JOIN meetings m ON m.id = s.meeting_id
        LEFT JOIN speakers sp ON sp.meeting_id = s.meeting_id AND sp.speaker_id = s.speaker_id
        ORDER BY m.started_at DESC, s.start_time ASC
        LIMIT ?
        `
      )
      .all(limit) as unknown as Array<{
      segment_id: string;
      meeting_id: string;
      meeting_title: string;
      speaker_name: string;
      start_time: number;
      text: string;
    }>;
    return rows.map((r) => ({
      meetingId: r.meeting_id,
      meetingTitle: r.meeting_title,
      segmentId: r.segment_id,
      speakerName: r.speaker_name,
      timestamp: r.start_time,
      text: r.text,
    }));
  }

  const rows = db
    .prepare(
      `
      SELECT s.id AS segment_id, s.meeting_id, m.title AS meeting_title,
             COALESCE(sp.display_name, s.speaker_id) AS speaker_name,
             s.start_time, s.text
      FROM transcript_segments s
      JOIN meetings m ON m.id = s.meeting_id
      LEFT JOIN speakers sp ON sp.meeting_id = s.meeting_id AND sp.speaker_id = s.speaker_id
      ORDER BY m.started_at DESC, s.start_time ASC
      `
    )
    .all() as unknown as Array<{
    segment_id: string;
    meeting_id: string;
    meeting_title: string;
    speaker_name: string;
    start_time: number;
    text: string;
  }>;

  const scored = rows
    .map((r) => {
      const hay = `${r.meeting_title} ${r.speaker_name} ${r.text}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (hay.includes(term)) score += 1;
      }
      return { row: r, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map(({ row: r }) => ({
    meetingId: r.meeting_id,
    meetingTitle: r.meeting_title,
    segmentId: r.segment_id,
    speakerName: r.speaker_name,
    timestamp: r.start_time,
    text: r.text,
  }));
}

interface BotSessionRow {
  id: string;
  meeting_id: string;
  meeting_url: string;
  title: string;
  provider: 'playwright' | 'recall';
  external_bot_id: string | null;
  status: BotStatus;
  auto_send_report: number;
  host_email: string | null;
  attendees_json: string;
  participants_json: string;
  chat_json: string;
  report_sent_at: string | null;
  error: string | null;
  created_at: string;
  ended_at: string | null;
}

function mapBotSessionRow(row: BotSessionRow): BotSession {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    meetingUrl: row.meeting_url,
    title: row.title,
    provider: row.provider,
    externalBotId: row.external_bot_id,
    status: row.status,
    autoSendReport: Boolean(row.auto_send_report),
    hostEmail: row.host_email ?? null,
    attendees: JSON.parse(row.attendees_json || '[]') as BotAttendee[],
    participants: JSON.parse(row.participants_json || '[]') as BotParticipant[],
    chatMessages: JSON.parse(row.chat_json || '[]') as BotChatMessage[],
    reportSentAt: row.report_sent_at,
    error: row.error,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}

export function createBotSession(input: {
  id?: string;
  meetingId: string;
  meetingUrl: string;
  title: string;
  provider: 'playwright' | 'recall';
  externalBotId?: string | null;
  autoSendReport?: boolean;
  hostEmail?: string | null;
  attendees?: BotAttendee[];
}): BotSession {
  const id = input.id || crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `
    INSERT INTO bot_sessions (
      id, meeting_id, meeting_url, title, provider, external_bot_id,
      status, auto_send_report, host_email, attendees_json, participants_json, chat_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'starting', ?, ?, ?, '[]', '[]', ?)
    `
  ).run(
    id,
    input.meetingId,
    input.meetingUrl,
    input.title,
    input.provider,
    input.externalBotId ?? null,
    input.autoSendReport === false ? 0 : 1,
    input.hostEmail ? input.hostEmail.trim().toLowerCase() : null,
    JSON.stringify(input.attendees || []),
    now
  );
  return getBotSession(id)!;
}

export function getBotSession(id: string): BotSession | null {
  const row = db
    .prepare(`SELECT * FROM bot_sessions WHERE id = ?`)
    .get(id) as unknown as BotSessionRow | undefined;
  return row ? mapBotSessionRow(row) : null;
}

export function getBotSessionByExternalId(externalBotId: string): BotSession | null {
  const row = db
    .prepare(`SELECT * FROM bot_sessions WHERE external_bot_id = ?`)
    .get(externalBotId) as unknown as BotSessionRow | undefined;
  return row ? mapBotSessionRow(row) : null;
}

export function listBotSessions(): BotSession[] {
  const rows = db
    .prepare(`SELECT * FROM bot_sessions ORDER BY created_at DESC LIMIT 50`)
    .all() as unknown as BotSessionRow[];
  return rows.map(mapBotSessionRow);
}

export function updateBotSession(
  id: string,
  patch: Partial<{
    externalBotId: string | null;
    status: BotStatus;
    attendees: BotAttendee[];
    participants: BotParticipant[];
    chatMessages: BotChatMessage[];
    reportSentAt: string | null;
    error: string | null;
    endedAt: string | null;
  }>
): BotSession | null {
  const current = getBotSession(id);
  if (!current) return null;
  db.prepare(
    `
    UPDATE bot_sessions
    SET external_bot_id = ?,
        status = ?,
        attendees_json = ?,
        participants_json = ?,
        chat_json = ?,
        report_sent_at = ?,
        error = ?,
        ended_at = ?
    WHERE id = ?
    `
  ).run(
    patch.externalBotId !== undefined ? patch.externalBotId : current.externalBotId,
    patch.status ?? current.status,
    JSON.stringify(patch.attendees ?? current.attendees),
    JSON.stringify(patch.participants ?? current.participants),
    JSON.stringify(patch.chatMessages ?? current.chatMessages),
    patch.reportSentAt !== undefined ? patch.reportSentAt : current.reportSentAt,
    patch.error !== undefined ? patch.error : current.error,
    patch.endedAt !== undefined ? patch.endedAt : current.endedAt,
    id
  );
  return getBotSession(id);
}

interface SuperAdminRow {
  id: string;
  email: string;
  name: string | null;
  added_by: string | null;
  auto_email_all: number;
  created_at: string;
}

function mapSuperAdminRow(row: SuperAdminRow): SuperAdmin {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    addedBy: row.added_by,
    autoEmailAll: Boolean(row.auto_email_all),
    createdAt: row.created_at,
  };
}

export function listSuperAdmins(): SuperAdmin[] {
  const rows = db
    .prepare(`SELECT * FROM super_admins ORDER BY created_at DESC`)
    .all() as unknown as SuperAdminRow[];
  return rows.map(mapSuperAdminRow);
}

export function addSuperAdmin(input: {
  email: string;
  name?: string | null;
  addedBy?: string | null;
  autoEmailAll?: boolean;
}): SuperAdmin {
  const email = input.email.trim().toLowerCase();
  const existing = db
    .prepare(`SELECT * FROM super_admins WHERE email = ?`)
    .get(email) as unknown as SuperAdminRow | undefined;
  if (existing) {
    db.prepare(
      `UPDATE super_admins SET name = COALESCE(?, name), auto_email_all = ? WHERE id = ?`
    ).run(input.name ?? null, input.autoEmailAll === false ? 0 : 1, existing.id);
    return mapSuperAdminRow(
      db.prepare(`SELECT * FROM super_admins WHERE id = ?`).get(existing.id) as unknown as SuperAdminRow
    );
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO super_admins (id, email, name, added_by, auto_email_all, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    email,
    input.name ?? null,
    input.addedBy ?? null,
    input.autoEmailAll === false ? 0 : 1,
    now
  );
  return mapSuperAdminRow(
    db.prepare(`SELECT * FROM super_admins WHERE id = ?`).get(id) as unknown as SuperAdminRow
  );
}

export function removeSuperAdmin(id: string): boolean {
  const res = db.prepare(`DELETE FROM super_admins WHERE id = ?`).run(id);
  return res.changes > 0;
}

export function isSuperAdminEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  const row = db
    .prepare(`SELECT id FROM super_admins WHERE email = ?`)
    .get(clean) as unknown as { id: string } | undefined;
  return Boolean(row);
}

export function getBotSessionByMeetingId(meetingId: string): BotSession | null {
  const row = db
    .prepare(`SELECT * FROM bot_sessions WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(meetingId) as unknown as BotSessionRow | undefined;
  return row ? mapBotSessionRow(row) : null;
}

export function listAllMeetingsForAdmin(): AdminMeetingEntry[] {
  const meetings = listMeetings();
  return meetings.map((meeting) => {
    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM transcript_segments WHERE meeting_id = ?`)
      .get(meeting.id) as unknown as { cnt: number };
    return {
      meeting,
      segmentCount: countRow?.cnt || 0,
      botSession: getBotSessionByMeetingId(meeting.id),
    };
  });
}

export function normalizeMeetingUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    // Strip tracking/auth query params so meet.google.com/abc-defg-hij?authuser=0 matches meet.google.com/abc-defg-hij
    return `${u.origin.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return rawUrl.trim().replace(/\/+$/, '');
  }
}

export function findActiveBotByMeetingUrl(meetingUrl: string): BotSession | null {
  const norm = normalizeMeetingUrl(meetingUrl);
  const rows = db
    .prepare(
      `SELECT * FROM bot_sessions WHERE status IN ('starting', 'joining', 'waiting_room', 'in_call') ORDER BY created_at DESC`
    )
    .all() as unknown as BotSessionRow[];
  for (const row of rows) {
    if (normalizeMeetingUrl(row.meeting_url) === norm) {
      return mapBotSessionRow(row);
    }
  }
  return null;
}

export function hasAutoJoinedEvent(eventKey: string): boolean {
  const row = db
    .prepare(`SELECT event_key FROM auto_joined_events WHERE event_key = ?`)
    .get(eventKey);
  return Boolean(row);
}

export function markAutoJoinedEvent(eventKey: string, botId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO auto_joined_events (event_key, bot_id, created_at) VALUES (?, ?, ?)`
  ).run(eventKey, botId, new Date().toISOString());
}

export function listConnectedGoogleUserIds(): Array<{ id: string; email: string }> {
  return db
    .prepare(`SELECT id, email FROM users WHERE access_token IS NOT NULL`)
    .all() as unknown as Array<{ id: string; email: string }>;
}
