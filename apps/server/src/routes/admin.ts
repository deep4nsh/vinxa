import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import {
  addSuperAdmin,
  getBotSessionByMeetingId,
  getMeetingDetail,
  isSuperAdminEmail,
  listAllMeetingsForAdmin,
  listSuperAdmins,
  removeSuperAdmin,
} from '../db.js';
import { getSessionUser } from '../auth/google.js';
import { getMeetingPdfForDownload, sendMeetingReport } from '../bot/report.js';

export const adminRouter = Router();

function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sign in with Google required for Super Admin access.' });
    return;
  }
  const existingAdmins = listSuperAdmins();
  if (existingAdmins.length > 0 && !isSuperAdminEmail(user.email)) {
    res.status(403).json({
      error: `Access denied for ${user.email}. Only Super Admins can access this portal.`,
    });
    return;
  }
  next();
}

adminRouter.use('/admin', requireSuperAdmin);

adminRouter.get('/admin/super-admins', (_req, res) => {
  res.json(listSuperAdmins());
});

adminRouter.post('/admin/super-admins', (req, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      name: z.string().max(120).optional(),
      autoEmailAll: z.boolean().default(true),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const actor = getSessionUser(req);
  const created = addSuperAdmin({
    email: parsed.data.email,
    name: parsed.data.name ?? null,
    addedBy: actor?.email ?? 'portal',
    autoEmailAll: parsed.data.autoEmailAll,
  });
  res.status(201).json(created);
});

adminRouter.delete('/admin/super-admins/:id', (req, res) => {
  const ok = removeSuperAdmin(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Super admin not found' });
    return;
  }
  res.json({ ok: true });
});

adminRouter.get('/admin/meetings', (_req, res) => {
  res.json(listAllMeetingsForAdmin());
});

adminRouter.get('/admin/meetings/:id', (req, res) => {
  const detail = getMeetingDetail(req.params.id);
  if (!detail) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  res.json({
    meeting: detail,
    botSession: getBotSessionByMeetingId(detail.id),
  });
});

adminRouter.post('/admin/meetings/:id/send-report', async (req, res) => {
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
      meetingId: req.params.id,
      recipients: parsed.data.recipients,
      includeSuperAdmins: true,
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

adminRouter.get('/admin/meetings/:id/report.pdf', async (req, res) => {
  try {
    const { filename, buffer } = await getMeetingPdfForDownload({ meetingId: req.params.id });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate PDF',
    });
  }
});
