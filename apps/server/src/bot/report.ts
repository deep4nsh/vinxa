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
  bot: BotSession | null
): string {
  const notes = meeting.notes;
  const participants = bot?.participants?.length
    ? bot.participants.map((p) => p.name)
    : meeting.speakers.map((s) => s.displayName);
  const uniqueParticipants = Array.from(new Set(participants.filter(Boolean)));

  const shareUrl = meeting.shareToken
    ? `${config.corsOrigin}/share/${meeting.shareToken}`
    : `${config.corsOrigin}/?meetingId=${encodeURIComponent(meeting.id)}`;

  const listItems = (items: string[], emptyText: string) =>
    items.length > 0
      ? `<ul style="margin:8px 0 0;padding-left:20px;color:#d4d4d8;">${items
          .map((i) => `<li style="margin:4px 0;">${escapeHtml(i)}</li>`)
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
      ? `<ul style="margin:8px 0 0;padding-left:20px;color:#d4d4d8;">${notes.actionItems
          .map((a) => {
            const meta = [a.owner ? `Owner: ${a.owner}` : null, a.deadline ? `Due: ${a.deadline}` : null]
              .filter(Boolean)
              .join(' • ');
            return `<li style="margin:4px 0;">${escapeHtml(a.task)}${
              meta ? ` <span style="color:#a1a1aa;font-size:12px;">(${escapeHtml(meta)})</span>` : ''
            }</li>`;
          })
          .join('')}</ul>`
      : `<p style="margin:6px 0 0;color:#71717a;font-size:13px;">No action items recorded.</p>`;

  const chatHtml =
    bot && bot.chatMessages.length > 0
      ? `<div style="margin-top:20px;">
          <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">In-Call Chat</h3>
          <div style="background:#18181b;border:1px solid #27272a;border-radius:8px;padding:12px;font-size:13px;color:#d4d4d8;">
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

  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;padding:28px;background:#09090b;color:#f4f4f5;border-radius:14px;border:1px solid #27272a;">
      <div style="border-bottom:1px solid #27272a;padding-bottom:16px;margin-bottom:20px;">
        <div style="font-size:12px;color:#818cf8;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;">Vinxa Meeting Report</div>
        <h1 style="margin:6px 0 4px;font-size:22px;color:#fff;">${escapeHtml(meeting.title)}</h1>
        <div style="font-size:13px;color:#a1a1aa;">
          ${new Date(meeting.startedAt).toLocaleString()}
          ${meeting.durationSec ? ` • ${Math.max(1, Math.round(meeting.durationSec / 60))} min` : ''}
          ${bot?.meetingUrl ? ` • <a href="${escapeHtml(bot.meetingUrl)}" style="color:#818cf8;">Meet Link</a>` : ''}
        </div>
      </div>

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Participants (${uniqueParticipants.length})</h3>
        <p style="margin:0;font-size:14px;color:#e4e4e7;">${
          uniqueParticipants.length > 0
            ? uniqueParticipants.map(escapeHtml).join(', ')
            : 'No participants detected'
        }</p>
      </div>

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Summary</h3>
        <p style="margin:0;font-size:14px;line-height:1.6;color:#d4d4d8;">${escapeHtml(
          notes?.summary || 'Transcript captured. Open the full report in Vinxa for details.'
        )}</p>
      </div>

      ${
        notes && notes.discussionPoints.length > 0
          ? `<div style="margin-bottom:18px;">
              <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Key Discussion Points</h3>
              ${listItems(notes.discussionPoints, '')}
            </div>`
          : ''
      }

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Decisions</h3>
        ${decisionsHtml}
      </div>

      <div style="margin-bottom:18px;">
        <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Action Items</h3>
        ${actionsHtml}
      </div>

      ${
        notes && notes.unresolvedQuestions.length > 0
          ? `<div style="margin-bottom:18px;">
              <h3 style="margin:0 0 6px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Unresolved Questions</h3>
              ${listItems(
                notes.unresolvedQuestions.map((q) => q.question),
                ''
              )}
            </div>`
          : ''
      }

      ${chatHtml}

      <div style="margin-top:20px;">
        <h3 style="margin:0 0 8px;font-size:14px;color:#a5b4fc;text-transform:uppercase;letter-spacing:0.05em;">Full Transcript (${meeting.segments.length} segments)</h3>
        ${
          meeting.segments.length > 0
            ? `<div style="background:#18181b;border:1px solid #27272a;border-radius:8px;padding:12px;max-height:480px;overflow:auto;font-size:13px;line-height:1.5;color:#d4d4d8;">
                ${meeting.segments
                  .map(
                    (seg) =>
                      `<div style="margin:6px 0;"><span style="color:#71717a;font-family:monospace;font-size:11px;">[${formatTimestampSec(
                        seg.startTime
                      )}]</span> <strong style="color:#fff;">${escapeHtml(
                        seg.speakerName
                      )}:</strong> ${escapeHtml(seg.text)}</div>`
                  )
                  .join('')}
              </div>`
            : `<p style="margin:6px 0 0;color:#71717a;font-size:13px;">No transcript segments recorded.</p>`
        }
      </div>

      <div style="margin-top:24px;padding-top:16px;border-top:1px solid #27272a;text-align:center;">
        <a href="${escapeHtml(shareUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:600;font-size:14px;">
          View Full Transcript & Notes in Vinxa
        </a>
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

export async function sendMeetingReport(input: {
  botId?: string;
  meetingId?: string;
  recipients?: string[];
  includeSuperAdmins?: boolean;
}): Promise<{
  sent: boolean;
  provider: string;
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

  const meeting = await ensureBotMeetingNotes(targetMeetingId);
  if (!meeting) {
    throw new Error('Meeting not found');
  }

  const memberSet = new Set<string>();
  const adminSet = new Set<string>();

  if (input.recipients && input.recipients.length > 0) {
    for (const email of input.recipients) {
      if (email && email.includes('@')) memberSet.add(email.trim().toLowerCase());
    }
  } else if (bot) {
    // 1. Meeting members receive ONLY this meeting's transcript & report
    for (const att of bot.attendees) {
      if (att.email && att.email.includes('@')) {
        const clean = att.email.trim().toLowerCase();
        if (att.organizer) adminSet.add(clean);
        else memberSet.add(clean);
      }
    }
    // 2. Host/Admin always receives every meeting they host, even if they didn't join
    if (bot.hostEmail && bot.hostEmail.includes('@')) {
      adminSet.add(bot.hostEmail.trim().toLowerCase());
    }
  }

  // 3. Super Admins (autoEmailAll) receive ALL meetings' transcripts whether invited/joined or not
  if (input.includeSuperAdmins !== false) {
    for (const sa of listSuperAdmins()) {
      if (sa.autoEmailAll && sa.email.includes('@')) {
        adminSet.add(sa.email.trim().toLowerCase());
      }
    }
  }

  const memberRecipients = Array.from(memberSet);
  const adminRecipients = Array.from(adminSet).filter((e) => !memberSet.has(e));
  const recipients = Array.from(new Set([...memberRecipients, ...adminRecipients]));
  const html = buildMeetingReportHtml(meeting, bot);

  if (recipients.length === 0) {
    return {
      sent: false,
      provider: 'none',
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
            subject: `Meeting Transcript & Report: ${meeting.title}`,
            html,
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
    recipients,
    sentTo: [],
    failedTo: [],
    memberRecipients,
    adminRecipients,
    html,
    note: `Report & transcript ready for ${recipients.join(', ')}. Add RESEND_API_KEY in .env to send live emails.`,
  };
}
