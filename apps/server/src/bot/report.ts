import crypto from 'node:crypto';
import { BotSession, MeetingDetail } from '@vinxa/shared';
import {
  getBotSession,
  getBotSessionByMeetingId,
  getMeetingDetail,
  listSuperAdmins,
  updateBotSession,
  updateMeeting,
} from '../db.js';
import { generateMeetingNotes } from '../ai/summarizer.js';
import { config } from '../config.js';
import { generateMeetingPdfBuffer } from './pdf.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTimestampSec(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function buildMeetingReportHtml(
  meeting: MeetingDetail,
  bot: BotSession | null,
  includeTranscript = true
): string {
  const notes = meeting.notes;
  const participants = bot?.participants?.length
    ? bot.participants.map((p) => p.name)
    : meeting.speakers.map((s) => s.displayName);
  const uniqueParticipants = Array.from(new Set(participants.filter(Boolean)));

  const baseAppUrl = config.appUrl.replace(/\/$/, '');
  const shareUrl = meeting.shareToken
    ? `${baseAppUrl}/shared/${meeting.shareToken}`
    : `${baseAppUrl}/?meetingId=${encodeURIComponent(meeting.id)}`;

  const listItems = (items: string[], emptyText: string) =>
    items.length > 0
      ? `<ul style="margin:8px 0 0;padding-left:20px;color:#d4d4f8;">${items
          .map((i) => `<li style="margin:5px 0;color:#e4e4e7;">${escapeHtml(i)}</li>`)
          .join('')}</ul>`
      : `<p style="margin:6px 0 0;color:#71717a;font-size:13px;">${emptyText}</p>`;

  const decisionsHtml =
    notes && notes.decisions.length > 0
      ? listItems(
          notes.decisions.map((d) => d.text),
          'No decisions recorded.'
        )
      : `<p style="margin:6px 0 0;color:#71717a;font-size:13px;">No decisions recorded.</p>`;

  const actionsHtml =
    notes && notes.actionItems.length > 0
      ? `<div style="margin-top:8px;">${notes.actionItems
          .map((a) => {
            const ownerBadge = a.owner
              ? `<span style="display:inline-block;background:#312e81;color:#c7d2fe;padding:2px 8px;border-radius:999px;font-size:11px;margin-right:6px;">${escapeHtml(
                  a.owner
                )}</span>`
              : '';
            const dueBadge = a.deadline
              ? `<span style="display:inline-block;background:#064e3b;color:#a7f3d0;padding:2px 8px;border-radius:999px;font-size:11px;">Due: ${escapeHtml(
                  a.deadline
                )}</span>`
              : '';
            return `<div style="background:#18181b;border:1px solid #27272a;border-radius:8px;padding:10px 12px;margin:6px 0;">
              <div style="color:#f4f4f5;font-size:13px;font-weight:500;">${escapeHtml(a.task)}</div>
              ${ownerBadge || dueBadge ? `<div style="margin-top:6px;">${ownerBadge}${dueBadge}</div>` : ''}
            </div>`;
          })
          .join('')}</div>`
      : `<p style="margin:6px 0 0;color:#71717a;font-size:13px;">No action items recorded.</p>`;

  const chatHtml =
    bot && bot.chatMessages.length > 0
      ? `<div style="margin-top:20px;">
          <h3 style="margin:0 0 6px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">In-Call Chat</h3>
          <div style="background:#18181b;border:1px solid #27272a;border-radius:10px;padding:12px;font-size:13px;color:#d4d4d8;">
            ${bot.chatMessages
              .map(
                (c) =>
                  `<div style="margin:4px 0;"><strong style="color:#fff;">${escapeHtml(
                    c.sender
                  )}:</strong> ${escapeHtml(c.text)}</div>`
              )
              .join('')}
          </div>
        </div>`
      : '';

  const transcriptHtml = includeTranscript
    ? `<div style="margin-top:22px;">
        <h3 style="margin:0 0 8px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Full Transcript (${meeting.segments.length} segments)</h3>
        ${
          meeting.segments.length > 0
            ? `<div style="background:#18181b;border:1px solid #27272a;border-radius:10px;padding:14px;max-height:520px;overflow:auto;font-size:13px;line-height:1.55;color:#d4d4d8;">
                ${meeting.segments
                  .map(
                    (seg) =>
                      `<div style="margin:6px 0;padding-bottom:6px;border-bottom:1px dashed #27272a;"><span style="color:#71717a;font-family:monospace;font-size:11px;">[${formatTimestampSec(
                        seg.startTime
                      )}]</span> <strong style="color:#c7d2fe;">${escapeHtml(
                        seg.speakerName
                      )}:</strong> ${escapeHtml(seg.text)}</div>`
                  )
                  .join('')}
              </div>`
            : `<p style="margin:6px 0 0;color:#71717a;font-size:13px;">No transcript segments recorded.</p>`
        }
      </div>`
    : '';

  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:660px;margin:0 auto;padding:28px;background:#09090b;color:#f4f4f5;border-radius:16px;border:1px solid #27272a;">
      <div style="background:linear-gradient(135deg,#312e81 0%,#4f46e5 60%,#059669 100%);padding:22px 24px;border-radius:12px;margin-bottom:22px;">
        <div style="font-size:11px;color:#e0e7ff;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;">Vinxa • Escape Bot Report</div>
        <h1 style="margin:6px 0 6px;font-size:22px;color:#fff;font-weight:800;">${escapeHtml(meeting.title)}</h1>
        <div style="font-size:13px;color:#e0e7ff;">
          ${new Date(meeting.startedAt).toLocaleString()}
          ${meeting.durationSec ? ` • ${Math.max(1, Math.round(meeting.durationSec / 60))} min` : ''}
          ${bot?.meetingUrl ? ` • <a href="${escapeHtml(bot.meetingUrl)}" style="color:#fff;text-decoration:underline;">Meet Link</a>` : ''}
        </div>
      </div>

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 8px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Participants (${uniqueParticipants.length})</h3>
        <div>
          ${
            uniqueParticipants.length > 0
              ? uniqueParticipants
                  .map(
                    (p) =>
                      `<span style="display:inline-block;background:#1e1b4b;border:1px solid #3730a3;color:#e0e7ff;padding:3px 10px;border-radius:999px;font-size:12px;margin:2px 4px 2px 0;">${escapeHtml(
                        p
                      )}</span>`
                  )
                  .join('')
              : '<span style="color:#71717a;font-size:13px;">No participants detected</span>'
          }
        </div>
      </div>

      <div style="margin-bottom:18px;background:#18181b;border:1px solid #27272a;border-radius:10px;padding:14px 16px;">
        <h3 style="margin:0 0 6px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Executive Summary</h3>
        <p style="margin:0;font-size:14px;line-height:1.6;color:#e4e4e7;">${escapeHtml(
          notes?.summary || 'Transcript captured. See the attached PDF and full transcript below.'
        )}</p>
      </div>

      ${
        notes && notes.discussionPoints.length > 0
          ? `<div style="margin-bottom:18px;">
              <h3 style="margin:0 0 6px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Key Discussion Points</h3>
              ${listItems(notes.discussionPoints, '')}
            </div>`
          : ''
      }

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 6px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Decisions</h3>
        ${decisionsHtml}
      </div>

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 6px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Action Items</h3>
        ${actionsHtml}
      </div>

      ${
        notes && notes.unresolvedQuestions.length > 0
          ? `<div style="margin-bottom:18px;">
              <h3 style="margin:0 0 6px;font-size:12px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.08em;">Unresolved Questions</h3>
              ${listItems(
                notes.unresolvedQuestions.map((q) => q.question),
                ''
              )}
            </div>`
          : ''
      }

      ${chatHtml}
      ${transcriptHtml}

      <div style="margin-top:26px;padding-top:18px;border-top:1px solid #27272a;text-align:center;">
        <a href="${escapeHtml(shareUrl)}" style="display:inline-block;background:linear-gradient(135deg,#4f46e5,#059669);color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:700;font-size:14px;">
          Open Interactive Report in Vinxa
        </a>
        <div style="margin-top:10px;font-size:11px;color:#71717a;">PDF report attached • Powered by Vinxa &amp; Escape Bot</div>
      </div>
    </div>
  `;
}

export async function ensureBotMeetingNotes(meetingId: string): Promise<MeetingDetail | null> {
  const detail = getMeetingDetail(meetingId);
  if (!detail) return null;
  if (!detail.notes && detail.segments.length > 0) {
    const notes = await generateMeetingNotes({
      title: detail.title,
      agenda: detail.agenda,
      segments: detail.segments,
    });
    updateMeeting(meetingId, { notes });
    return getMeetingDetail(meetingId);
  }
  return detail;
}

export async function getMeetingPdfForDownload(input: {
  botId?: string;
  meetingId?: string;
}): Promise<{ filename: string; buffer: Buffer }> {
  const bot = input.botId
    ? getBotSession(input.botId)
    : input.meetingId
      ? getBotSessionByMeetingId(input.meetingId)
      : null;
  const targetMeetingId = bot?.meetingId || input.meetingId;
  if (!targetMeetingId) {
    throw new Error('Bot session or meeting not found');
  }
  let meeting = await ensureBotMeetingNotes(targetMeetingId);
  if (!meeting) {
    throw new Error('Meeting not found');
  }

  // Ensure a public read-only shareToken exists so emailed links work for all recipients
  if (!meeting.shareToken) {
    const token = crypto.randomBytes(16).toString('hex');
    updateMeeting(meeting.id, { shareToken: token });
    meeting = { ...meeting, shareToken: token };
  }
  const buffer = await generateMeetingPdfBuffer(meeting, bot);
  const slug = meeting.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'meeting';
  return { filename: `${slug}-report.pdf`, buffer };
}

export async function sendMeetingReport(input: {
  botId?: string;
  meetingId?: string;
  recipients?: string[];
  includeSuperAdmins?: boolean;
  includePdf?: boolean;
  includeTranscript?: boolean;
}): Promise<{
  sent: boolean;
  provider: string;
  pdfAttached: boolean;
  recipients: string[];
  sentTo: string[];
  failedTo: Array<{ email: string; error: string }>;
  memberRecipients: string[];
  adminRecipients: string[];
  html: string;
  note?: string;
}> {
  const bot = input.botId
    ? getBotSession(input.botId)
    : input.meetingId
      ? getBotSessionByMeetingId(input.meetingId)
      : null;

  const targetMeetingId = bot?.meetingId || input.meetingId;
  if (!targetMeetingId) {
    throw new Error('Bot session or meeting not found');
  }

  let meeting = await ensureBotMeetingNotes(targetMeetingId);
  if (!meeting) {
    throw new Error('Meeting not found');
  }

  // Ensure a public read-only shareToken exists so emailed links work for all recipients
  if (!meeting.shareToken) {
    const token = crypto.randomBytes(16).toString('hex');
    updateMeeting(meeting.id, { shareToken: token });
    meeting = { ...meeting, shareToken: token };
  }

  const memberSet = new Set<string>();
  const adminSet = new Set<string>();

  if (input.recipients && input.recipients.length > 0) {
    for (const email of input.recipients) {
      if (email && email.includes('@')) memberSet.add(email.trim().toLowerCase());
    }
  }
  if (bot) {
    // 1. Every Calendar member (whether they joined or not) receives ONLY this meeting's transcript & PDF
    for (const att of bot.attendees) {
      if (att.email && att.email.includes('@')) {
        const clean = att.email.trim().toLowerCase();
        if (att.organizer) adminSet.add(clean);
        else if (!input.recipients || input.recipients.length === 0) memberSet.add(clean);
      }
    }
    // 2. Host/Admin always receives every meeting they host, even if they didn't join
    if (bot.hostEmail && bot.hostEmail.includes('@')) {
      adminSet.add(bot.hostEmail.trim().toLowerCase());
    }
  }

  // 3. Super Admins (including deepansh.gup124@gmail.com) ALWAYS receive EVERY transcript
  if (input.includeSuperAdmins !== false) {
    for (const envEmail of config.superAdminEmails) {
      if (envEmail && envEmail.includes('@')) {
        adminSet.add(envEmail.trim().toLowerCase());
      }
    }
    for (const sa of listSuperAdmins()) {
      if (sa.autoEmailAll && sa.email.includes('@')) {
        adminSet.add(sa.email.trim().toLowerCase());
      }
    }
  }

  const memberRecipients = Array.from(memberSet);
  const adminRecipients = Array.from(adminSet).filter((e) => !memberSet.has(e));
  const recipients = Array.from(new Set([...memberRecipients, ...adminRecipients]));
  const html = buildMeetingReportHtml(meeting, bot, input.includeTranscript !== false);

  let pdfAttachment: { filename: string; content: string } | null = null;
  if (input.includePdf !== false) {
    try {
      const pdfBuf = await generateMeetingPdfBuffer(meeting, bot);
      const slug =
        meeting.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'meeting';
      pdfAttachment = {
        filename: `${slug}-report.pdf`,
        content: pdfBuf.toString('base64'),
      };
    } catch (err) {
      console.warn('PDF generation skipped:', err);
    }
  }

  if (recipients.length === 0) {
    return {
      sent: false,
      provider: 'none',
      pdfAttached: Boolean(pdfAttachment),
      recipients: [],
      sentTo: [],
      failedTo: [],
      memberRecipients: [],
      adminRecipients: [],
      html,
      note: 'No attendee, host, or super admin emails found.',
    };
  }

  const resendKey = process.env.RESEND_API_KEY || '';
  const fromEmail = process.env.REMINDER_FROM_EMAIL || 'Vinxa <onboarding@resend.dev>';

  if (resendKey) {
    const sentTo: string[] = [];
    const failedTo: Array<{ email: string; error: string }> = [];

    // Send individual emails so members only see their own meeting report and one failure doesn't block others
    for (const to of recipients) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${resendKey}`,
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [to],
            subject: `Meeting Transcript & PDF Report: ${meeting.title}`,
            html,
            ...(pdfAttachment ? { attachments: [pdfAttachment] } : {}),
          }),
        });
        if (!res.ok) {
          failedTo.push({ email: to, error: await res.text() });
        } else {
          sentTo.push(to);
        }
      } catch (err) {
        failedTo.push({
          email: to,
          error: err instanceof Error ? err.message : 'Send failed',
        });
      }
    }

    if (bot && sentTo.length > 0) {
      updateBotSession(bot.id, { reportSentAt: new Date().toISOString() });
    }
    return {
      sent: sentTo.length > 0,
      provider: 'resend',
      pdfAttached: Boolean(pdfAttachment),
      recipients,
      sentTo,
      failedTo,
      memberRecipients,
      adminRecipients,
      html,
      note:
        failedTo.length > 0
          ? `Sent to ${sentTo.join(', ') || 'none'}. Failed for: ${failedTo
              .map((f) => f.email)
              .join(', ')}`
          : undefined,
    };
  }

  return {
    sent: false,
    provider: 'preview',
    pdfAttached: Boolean(pdfAttachment),
    recipients,
    sentTo: [],
    failedTo: [],
    memberRecipients,
    adminRecipients,
    html,
    note: `Report & transcript ready for ${recipients.join(', ')}. Add RESEND_API_KEY in .env to send live emails.`,
  };
}
