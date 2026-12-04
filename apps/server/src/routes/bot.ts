import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getBotSession, listBotSessions } from '../db.js';
import { getSessionUser } from '../auth/google.js';
import { launchMeetBot, leaveMeetBot } from '../bot/manager.js';
import { openBotLoginWindow } from '../bot/playwright-bot.js';
import { handleRecallWebhook } from '../bot/recall-bot.js';
import { getMeetingPdfForDownload, sendMeetingReport } from '../bot/report.js';

export const botRouter = Router();

function requireBotAuth(req: Request, res: Response, next: NextFunction): void {
  if (config.googleClientId && !getSessionUser(req)) {
    res.status(401).json({ error: 'Sign in with Google required to manage Meet bots.' });
    return;
  }
  next();
}

botRouter.use('/bot/join', requireBotAuth);
botRouter.use('/bot/sessions', requireBotAuth);
botRouter.use('/bot/login', requireBotAuth);

botRouter.post('/bot/login', async (_req, res) => {
  try {
    await openBotLoginWindow();
    res.json({ ok: true, message: 'Bot Chrome window opened. Sign into Google there.' });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to open bot login window',
    });
  }
});

const AttendeeSchema = z.object({
  email: z.string().email(),
  name: z.string().nullable().optional(),
  responseStatus: z.string().optional(),
  organizer: z.boolean().optional(),
});

botRouter.post('/bot/join', async (req, res) => {
  const parsed = z
    .object({
      meetingUrl: z
        .string()
        .url()
        .refine(
          (u) =>
            /https:\/\/(?:meet\.google\.com\/|[\w.-]*zoom\.us\/|teams\.microsoft\.com\/)/i.test(
              u
            ),
          'Provide a valid Google Meet, Zoom, or Teams URL'
        ),
      title: z.string().max(200).optional(),
      language: z.string().default('en'),
      autoSendReport: z.boolean().default(true),
      provider: z.enum(['playwright', 'recall']).optional(),
      attendees: z.array(AttendeeSchema).optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  try {
    const user = getSessionUser(req);
    const session = await launchMeetBot({
      meetingUrl: parsed.data.meetingUrl,
      title: parsed.data.title,
      language: parsed.data.language,
      autoSendReport: parsed.data.autoSendReport,
      provider: parsed.data.provider,
      hostEmail: user?.email || null,
      attendees: (parsed.data.attendees || []).map((a) => ({
        email: a.email,
        name: a.name ?? null,
        responseStatus: a.responseStatus,
        organizer: a.organizer,
      })),
    });
    res.status(201).json(session);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to launch bot',
    });
  }
});

botRouter.get('/bot/sessions', (_req, res) => {
  res.json(listBotSessions());
});

botRouter.get('/bot/sessions/:id', (req, res) => {
  const session = getBotSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Bot session not found' });
    return;
  }
  res.json(session);
});

botRouter.post('/bot/sessions/:id/leave', async (req, res) => {
  const session = await leaveMeetBot(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Bot session not found' });
    return;
  }
  res.json(session);
});

botRouter.post('/bot/sessions/:id/send-report', async (req, res) => {
  const parsed = z
    .object({
      recipients: z.array(z.string().email()).optional(),
      includePdf: z.boolean().optional(),
      includeTranscript: z.boolean().optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  try {
    const result = await sendMeetingReport({
      botId: req.params.id,
      recipients: parsed.data.recipients,
      includePdf: parsed.data.includePdf,
      includeTranscript: parsed.data.includeTranscript,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to send report',
    });
  }
});

botRouter.get('/bot/sessions/:id/report.pdf', async (req, res) => {
  try {
    const { filename, buffer } = await getMeetingPdfForDownload({ botId: req.params.id });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate PDF',
    });
  }
});

botRouter.post('/bot/webhook/recall', async (req, res) => {
  if (config.recallWebhookSecret) {
    const provided =
      req.headers['x-recall-webhook-secret'] || req.headers['authorization'];
    if (provided !== config.recallWebhookSecret && provided !== `Bearer ${config.recallWebhookSecret}`) {
      res.status(401).json({ error: 'Invalid webhook secret' });
      return;
    }
  }
  try {
    await handleRecallWebhook(req.body);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Webhook handling failed',
    });
  }
});
