import { chromium } from 'playwright';
import fs from 'node:fs';
import type { BotSession, MeetingDetail } from '@vinxa/shared';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatSec(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function buildMeetingPdfHtml(
  meeting: MeetingDetail,
  bot: BotSession | null
): string {
  const notes = meeting.notes;
  const participants = Array.from(
    new Set(
      (bot?.participants?.length
        ? bot.participants.map((p) => p.name)
        : meeting.speakers.map((s) => s.displayName)
      ).filter(Boolean)
    )
  );

  const durationMin = meeting.durationSec
    ? `${Math.max(1, Math.round(meeting.durationSec / 60))} min`
    : 'Live / N/A';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #18181b;
      margin: 0;
      padding: 0;
      line-height: 1.55;
      font-size: 12px;
    }
    .header {
      background: linear-gradient(135deg, #312e81 0%, #4f46e5 55%, #059669 100%);
      color: #ffffff;
      padding: 28px 32px;
      border-radius: 12px;
      margin-bottom: 22px;
    }
    .brand {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      opacity: 0.85;
    }
    .title {
      font-size: 22px;
      font-weight: 800;
      margin: 6px 0 6px;
    }
    .meta {
      font-size: 11px;
      opacity: 0.9;
    }
    .section {
      margin-bottom: 18px;
      page-break-inside: avoid;
    }
    .section-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #4f46e5;
      border-bottom: 1.5px solid #e4e4e7;
      padding-bottom: 4px;
      margin: 0 0 10px;
    }
    .pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .pill {
      display: inline-block;
      background: #eef2ff;
      color: #3730a3;
      border: 1px solid #c7d2fe;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
    }
    .card {
      background: #fafafa;
      border: 1px solid #e4e4e7;
      border-radius: 8px;
      padding: 12px 14px;
    }
    ul {
      margin: 0;
      padding-left: 18px;
    }
    li {
      margin: 5px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    th, td {
      text-align: left;
      padding: 7px 10px;
      border-bottom: 1px solid #e4e4e7;
    }
    th {
      background: #f4f4f5;
      font-weight: 700;
      color: #3f3f46;
    }
    .transcript-line {
      padding: 6px 0;
      border-bottom: 1px dashed #f4f4f5;
    }
    .ts {
      font-family: monospace;
      font-size: 10px;
      color: #71717a;
      margin-right: 6px;
    }
    .spk {
      font-weight: 700;
      color: #312e81;
      margin-right: 6px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">Vinxa • Escape Bot Meeting Report</div>
    <div class="title">${escapeHtml(meeting.title)}</div>
    <div class="meta">
      ${new Date(meeting.startedAt).toLocaleString()} &nbsp;•&nbsp; Duration: ${durationMin}
      ${bot?.meetingUrl ? ` &nbsp;•&nbsp; ${escapeHtml(bot.meetingUrl)}` : ''}
    </div>
  </div>

  <div class="section">
    <h2 class="section-title">Participants (${participants.length})</h2>
    <div class="pills">
      ${
        participants.length > 0
          ? participants.map((p) => `<span class="pill">${escapeHtml(p)}</span>`).join('')
          : '<span style="color:#71717a;">No participants recorded</span>'
      }
    </div>
  </div>

  <div class="section">
    <h2 class="section-title">Executive Summary</h2>
    <div class="card">
      ${escapeHtml(
        notes?.summary || 'Full meeting transcript captured below.'
      )}
    </div>
  </div>

  ${
    notes && notes.discussionPoints.length > 0
      ? `<div class="section">
          <h2 class="section-title">Key Discussion Points</h2>
          <div class="card"><ul>${notes.discussionPoints
            .map((d) => `<li>${escapeHtml(d)}</li>`)
            .join('')}</ul></div>
        </div>`
      : ''
  }

  ${
    notes && notes.decisions.length > 0
      ? `<div class="section">
          <h2 class="section-title">Decisions</h2>
          <div class="card"><ul>${notes.decisions
            .map((d) => `<li>${escapeHtml(d.text)}</li>`)
            .join('')}</ul></div>
        </div>`
      : ''
  }

  ${
    notes && notes.actionItems.length > 0
      ? `<div class="section">
          <h2 class="section-title">Action Items</h2>
          <table>
            <thead><tr><th>Task</th><th>Owner</th><th>Deadline</th></tr></thead>
            <tbody>
              ${notes.actionItems
                .map(
                  (a) => `<tr>
                    <td>${escapeHtml(a.task)}</td>
                    <td>${escapeHtml(a.owner || 'Unassigned')}</td>
                    <td>${escapeHtml(a.deadline || '—')}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`
      : ''
  }

  ${
    notes && notes.unresolvedQuestions.length > 0
      ? `<div class="section">
          <h2 class="section-title">Unresolved Questions</h2>
          <div class="card"><ul>${notes.unresolvedQuestions
            .map((q) => `<li>${escapeHtml(q.question)}</li>`)
            .join('')}</ul></div>
        </div>`
      : ''
  }

  ${
    bot && bot.chatMessages.length > 0
      ? `<div class="section">
          <h2 class="section-title">In-Call Chat (${bot.chatMessages.length})</h2>
          <div class="card">
            ${bot.chatMessages
              .map(
                (c) =>
                  `<div style="margin:4px 0;"><strong>${escapeHtml(
                    c.sender
                  )}:</strong> ${escapeHtml(c.text)}</div>`
              )
              .join('')}
          </div>
        </div>`
      : ''
  }

  <div class="section" style="page-break-inside: auto;">
    <h2 class="section-title">Full Transcript (${meeting.segments.length} segments)</h2>
    ${
      meeting.segments.length > 0
        ? meeting.segments
            .map(
              (seg) => `<div class="transcript-line">
                <span class="ts">[${formatSec(seg.startTime)}]</span>
                <span class="spk">${escapeHtml(seg.speakerName)}:</span>
                <span>${escapeHtml(seg.text)}</span>
              </div>`
            )
            .join('')
        : '<p style="color:#71717a;">No transcript segments recorded.</p>'
    }
  </div>
</body>
</html>`;
}

export async function generateMeetingPdfBuffer(
  meeting: MeetingDetail,
  bot: BotSession | null
): Promise<Buffer> {
  const html = buildMeetingPdfHtml(meeting, bot);
  const useChrome =
    process.platform === 'darwin' &&
    fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

  const browser = await chromium.launch({
    headless: true,
    channel: useChrome ? 'chrome' : undefined,
    args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => {});
  }
}
