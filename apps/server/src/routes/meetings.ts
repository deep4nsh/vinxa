import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { z } from 'zod';
import { AudioSourceModeSchema } from '@vinxa/shared';
import { config } from '../config.js';
import {
  addHighlight,
  createMeeting,
  deleteMeeting,
  getMeeting,
  getMeetingAudioPath,
  getMeetingByShareToken,
  getMeetingDetail,
  getSegments,
  listMeetings,
  renameSpeaker,
  updateActionItem,
  updateMeeting,
} from '../db.js';
import { generateMeetingNotes } from '../ai/summarizer.js';
import { getMeetingPdfForDownload, sendMeetingReport } from '../bot/report.js';
import { answerMeetingQuestion } from '../ai/qa.js';
import { detectDecisionDrift } from '../ai/drift.js';
import { closeMeetingSession } from '../ws/gateway.js';
import {
  fetchGoogleCalendarEvents,
  fetchUpcomingEvents,
  getCalendarSettings,
  saveCalendarSettings,
  sendMeetingReminderEmail,
} from '../calendar/service.js';
import {
  buildGoogleAuthUrl,
  clearSessionCookie,
  exchangeGoogleCode,
  getSessionUser,
  setSessionCookie,
  signSession,
} from '../auth/google.js';
import { enqueueGnaniRequest } from '../stt/gnani.js';

export const meetingsRouter = Router();

meetingsRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    sttProvider: config.deepgramApiKey
      ? 'deepgram'
      : config.gnaniApiKey
        ? 'gnani-prisma-v3'
        : config.groqApiKey
          ? 'groq-whisper-v3-turbo'
          : config.whisperLiveUrl
            ? 'whisperlive'
            : 'browser-fallback',
    llmProvider: config.adaptionApiKey
      ? `adaption:${config.adaptionModel}`
      : config.gnaniApiKey
        ? 'gnani-evon-v3.5'
        : config.geminiApiKey
          ? 'gemini'
          : config.openaiApiKey
            ? 'openai'
            : config.groqApiKey
              ? 'groq'
              : config.ollamaBaseUrl
                ? 'ollama'
                : 'deterministic-fallback',
    ttsProvider: config.gnaniApiKey ? 'gnani-timbre-v2.5' : 'browser-speech',
  });
});

meetingsRouter.post('/tts', async (req, res) => {
  const parsed = z
    .object({
      text: z.string().min(1).max(1500),
      language: z.string().default('en-IN'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (!config.gnaniApiKey) {
    res.status(503).json({ error: 'Gnani TTS not configured' });
    return;
  }
  try {
    const audioBuf = await enqueueGnaniRequest(async () => {
      const upstream = await fetch('https://api.vachana.ai/api/v1/tts/inference', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key-ID': config.gnaniApiKey,
        },
        body: JSON.stringify({
          text: parsed.data.text,
          model: config.gnaniTtsModel,
          language: parsed.data.language === 'en' ? 'en-IN' : parsed.data.language,
        }),
      });
      if (!upstream.ok) {
        throw new Error(`Gnani TTS ${upstream.status}: ${await upstream.text()}`);
      }
      const ctype = upstream.headers.get('content-type') || 'audio/wav';
      const arr = Buffer.from(await upstream.arrayBuffer());
      return { ctype, arr };
    });

    res.setHeader('Content-Type', audioBuf.ctype);
    res.send(audioBuf.arr);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'TTS failed',
    });
  }
});

meetingsRouter.post('/meetings', (req, res) => {
  const parsed = z
    .object({
      title: z.string().min(1).max(200),
      agenda: z.string().max(1000).nullable().optional(),
      language: z.string().min(2).max(16).optional(),
      audioSource: AudioSourceModeSchema.default('microphone'),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const meeting = createMeeting(parsed.data);
  res.status(201).json(meeting);
});

meetingsRouter.get('/meetings', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  res.json(listMeetings(q));
});

meetingsRouter.get('/meetings/:id', (req, res) => {
  const detail = getMeetingDetail(req.params.id);
  if (!detail) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  res.json(detail);
});

meetingsRouter.get('/meetings/:id/drift', async (req, res) => {
  const items = await detectDecisionDrift(req.params.id);
  res.json({ items });
});

meetingsRouter.patch('/meetings/:id', (req, res) => {
  const parsed = z
    .object({
      title: z.string().min(1).max(200).optional(),
      agenda: z.string().max(1000).nullable().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const updated = updateMeeting(req.params.id, parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  res.json(updated);
});

meetingsRouter.delete('/meetings/:id', async (req, res) => {
  await closeMeetingSession(req.params.id);
  const deleted = deleteMeeting(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  res.json({ deleted: true });
});

meetingsRouter.post(
  '/meetings/:id/audio',
  express.raw({ type: '*/*', limit: '200mb' }),
  (req, res) => {
    const meeting = getMeeting(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }

    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (buf.length === 0) {
      res.status(400).json({ error: 'Empty audio payload' });
      return;
    }

    const filePath = path.join(config.recordingsDir, `${meeting.id}.webm`);
    fs.writeFileSync(filePath, buf);
    const updated = updateMeeting(meeting.id, { audioPath: filePath });
    res.json({ ok: true, audioUrl: updated?.audioUrl });
  }
);

function streamAudioFile(filePath: string, req: express.Request, res: express.Response) {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Audio file not found' });
    return;
  }
  const stat = fs.statSync(filePath);
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': 'audio/webm',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': 'audio/webm',
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

meetingsRouter.get('/meetings/:id/audio', (req, res) => {
  const audioPath = getMeetingAudioPath(req.params.id);
  if (!audioPath) {
    res.status(404).json({ error: 'No audio recorded for this meeting' });
    return;
  }
  streamAudioFile(audioPath, req, res);
});

meetingsRouter.post('/meetings/:id/stop', async (req, res) => {
  const meeting = getMeeting(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }

  const durationSec =
    typeof req.body?.durationSec === 'number'
      ? Math.max(0, Math.round(req.body.durationSec))
      : Math.max(
          0,
          Math.round((Date.now() - new Date(meeting.startedAt).getTime()) / 1000)
        );

  await closeMeetingSession(meeting.id);

  updateMeeting(meeting.id, {
    status: 'processing',
    endedAt: new Date().toISOString(),
    durationSec,
  });

  try {
    const segments = getSegments(meeting.id);
    const notes = await generateMeetingNotes({
      title: meeting.title,
      agenda: meeting.agenda,
      segments,
    });
    updateMeeting(meeting.id, { status: 'completed', notes });
    if (segments.length > 0) {
      void sendMeetingReport({
        meetingId: meeting.id,
        includeSuperAdmins: true,
      }).catch((err) => {
        console.warn('Auto-send meeting report skipped:', err);
      });
    }
  } catch (err) {
    console.error('Error generating notes:', err);
    updateMeeting(meeting.id, { status: 'failed' });
  }

  res.json(getMeetingDetail(meeting.id));
});

meetingsRouter.post('/meetings/:id/notes/generate', async (req, res) => {
  const meeting = getMeeting(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }

  const segments = getSegments(meeting.id);
  const notes = await generateMeetingNotes({
    title: meeting.title,
    agenda: meeting.agenda,
    segments,
  });
  updateMeeting(meeting.id, { status: 'completed', notes });
  res.json(getMeetingDetail(meeting.id));
});

meetingsRouter.patch('/meetings/:id/speakers/:speakerId', (req, res) => {
  const parsed = z
    .object({ displayName: z.string().min(1).max(80) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const speakers = renameSpeaker(
    req.params.id,
    req.params.speakerId,
    parsed.data.displayName.trim()
  );
  res.json({ speakers });
});

meetingsRouter.post('/meetings/:id/highlights', (req, res) => {
  const parsed = z
    .object({
      title: z.string().min(1).max(200).default('Key Moment'),
      timestamp: z.number().min(0),
      segmentId: z.string().nullable().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const highlight = addHighlight({
    meetingId: req.params.id,
    ...parsed.data,
  });
  res.status(201).json(highlight);
});

meetingsRouter.patch('/meetings/:id/actions/:actionId', (req, res) => {
  const parsed = z
    .object({
      owner: z.string().max(100).nullable().optional(),
      deadline: z.string().max(100).nullable().optional(),
      completed: z.boolean().optional(),
      task: z.string().min(1).max(500).optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const notes = updateActionItem(
    req.params.id,
    req.params.actionId,
    parsed.data
  );
  if (!notes) {
    res.status(404).json({ error: 'Meeting or notes not found' });
    return;
  }
  res.json({ notes });
});

meetingsRouter.post('/meetings/:id/share', (req, res) => {
  const meeting = getMeeting(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  const token = meeting.shareToken || crypto.randomBytes(16).toString('hex');
  updateMeeting(meeting.id, { shareToken: token });
  res.json({ shareToken: token });
});

meetingsRouter.delete('/meetings/:id/share', (req, res) => {
  const updated = updateMeeting(req.params.id, { shareToken: null });
  if (!updated) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  res.json({ revoked: true });
});

meetingsRouter.get('/shared/:token', (req, res) => {
  const detail = getMeetingByShareToken(req.params.token);
  if (!detail) {
    res.status(404).json({ error: 'Shared notes not found or link revoked' });
    return;
  }
  res.json({
    ...detail,
    audioUrl: detail.audioUrl ? `/api/shared/${req.params.token}/audio` : null,
  });
});

meetingsRouter.get('/shared/:token/report.pdf', async (req, res) => {
  const detail = getMeetingByShareToken(req.params.token);
  if (!detail) {
    res.status(404).json({ error: 'Shared meeting not found' });
    return;
  }
  try {
    const { filename, buffer } = await getMeetingPdfForDownload({ meetingId: detail.id });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate PDF',
    });
  }
});

meetingsRouter.get('/shared/:token/audio', (req, res) => {
  const detail = getMeetingByShareToken(req.params.token);
  if (!detail) {
    res.status(404).json({ error: 'Shared notes not found' });
    return;
  }
  const audioPath = getMeetingAudioPath(detail.id);
  if (!audioPath) {
    res.status(404).json({ error: 'No audio available' });
    return;
  }
  streamAudioFile(audioPath, req, res);
});

meetingsRouter.post('/meetings/:id/webhook', async (req, res) => {
  const detail = getMeetingDetail(req.params.id);
  if (!detail || !detail.notes) {
    res.status(404).json({ error: 'Meeting notes not found' });
    return;
  }
  const webhookUrl =
    typeof req.body?.webhookUrl === 'string' && req.body.webhookUrl.trim()
      ? req.body.webhookUrl.trim()
      : config.defaultWebhookUrl;

  if (!webhookUrl) {
    res.status(400).json({ error: 'Webhook URL is required' });
    return;
  }

  const payload = {
    source: 'vinxa',
    meetingId: detail.id,
    meetingTitle: detail.title,
    decisions: detail.notes.decisions,
    actionItems: detail.notes.actionItems,
    exportedAt: new Date().toISOString(),
  };

  try {
    const upstream = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    res.json({ ok: upstream.ok, status: upstream.status });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Webhook delivery failed',
    });
  }
});

meetingsRouter.post('/qa', async (req, res) => {
  const parsed = z
    .object({ question: z.string().min(2).max(500) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const result = await answerMeetingQuestion(parsed.data.question);
  res.json(result);
});

meetingsRouter.get('/calendar/settings', (_req, res) => {
  res.json(getCalendarSettings());
});

meetingsRouter.post('/calendar/settings', (req, res) => {
  const parsed = z
    .object({
      icsUrl: z.string().max(1000).default(''),
      reminderEmail: z.string().max(200).default(''),
      leadMinutes: z.number().int().min(1).max(30).default(2),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  res.json(saveCalendarSettings(parsed.data));
});

meetingsRouter.get('/auth/me', (req, res) => {
  const user = getSessionUser(req);
  res.json({
    user: user
      ? {
          id: user.id,
          googleId: user.googleId,
          email: user.email,
          name: user.name,
          avatarUrl: user.avatarUrl,
        }
      : null,
    googleConfigured: Boolean(config.googleClientId && config.googleClientSecret),
  });
});

meetingsRouter.get('/auth/google', (_req, res) => {
  if (!config.googleClientId || !config.googleClientSecret) {
    res.redirect(`${config.corsOrigin}/?authError=google_not_configured`);
    return;
  }
  res.redirect(buildGoogleAuthUrl());
});

meetingsRouter.get('/auth/google/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code) {
    res.redirect(`${config.corsOrigin}/?authError=missing_code`);
    return;
  }
  try {
    const user = await exchangeGoogleCode(code);
    setSessionCookie(res, user.id);
    const token = signSession(user.id);
    // Auto-populate reminderEmail if not set yet
    const cal = getCalendarSettings();
    if (!cal.reminderEmail) {
      saveCalendarSettings({ ...cal, reminderEmail: user.email });
    }
    res.redirect(`${config.corsOrigin}/#session=${encodeURIComponent(token)}`);
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    res.redirect(`${config.corsOrigin}/?authError=oauth_failed`);
  }
});

meetingsRouter.post('/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

meetingsRouter.get('/calendar/events', async (req, res) => {
  try {
    const user = getSessionUser(req);
    const settings = getCalendarSettings();

    // If a custom .ics link is configured, follow ONLY that calendar's events and times
    if (settings.icsUrl) {
      const icsEvents = await fetchUpcomingEvents();
      res.json({
        events: icsEvents,
        googleConnected: Boolean(user),
        source: 'ics',
      });
      return;
    }

    const googleRes = user
      ? await fetchGoogleCalendarEvents(user.id)
      : { events: [], error: undefined };
    res.json({
      events: googleRes.events,
      googleConnected: Boolean(user),
      source: user ? 'google' : 'none',
      error: googleRes.error,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to fetch calendar',
      events: [],
    });
  }
});

meetingsRouter.post('/calendar/notify', async (req, res) => {
  const parsed = z
    .object({
      to: z.string().email(),
      eventTitle: z.string().min(1),
      startTime: z.string(),
      launchUrl: z.string().url(),
      meetingUrl: z.string().nullable().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  try {
    const result = await sendMeetingReminderEmail(parsed.data);
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to send email',
    });
  }
});
