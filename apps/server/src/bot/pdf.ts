import PDFDocument from 'pdfkit';
import type { BotSession, MeetingDetail } from '@vinxa/shared';

function formatSec(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export async function generateMeetingPdfBuffer(
  meeting: MeetingDetail,
  bot: BotSession | null
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      bufferPages: true,
      info: {
        Title: `${meeting.title} — Vinxa Report`,
        Author: 'Vinxa • Escape Bot',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 88;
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

    // Header Banner
    const headerTop = doc.y;
    doc.save();
    doc.roundedRect(44, headerTop, pageWidth, 82, 8).fill('#312e81');
    doc
      .fillColor('#c7d2fe')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text('VINXA • ESCAPE BOT MEETING REPORT', 60, headerTop + 14, {
        width: pageWidth - 32,
      });
    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(17)
      .text(meeting.title, 60, headerTop + 28, {
        width: pageWidth - 32,
        ellipsis: true,
      });
    doc
      .fillColor('#e0e7ff')
      .font('Helvetica')
      .fontSize(9.5)
      .text(
        `${new Date(meeting.startedAt).toLocaleString()}   •   Duration: ${durationMin}${
          bot?.meetingUrl ? `   •   ${bot.meetingUrl}` : ''
        }`,
        60,
        headerTop + 54,
        { width: pageWidth - 32, ellipsis: true }
      );
    doc.restore();
    doc.y = headerTop + 98;

    const sectionHeader = (label: string) => {
      if (doc.y > doc.page.height - 100) doc.addPage();
      doc
        .moveDown(0.4)
        .fillColor('#4f46e5')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text(label.toUpperCase());
      doc
        .moveTo(44, doc.y + 2)
        .lineTo(44 + pageWidth, doc.y + 2)
        .lineWidth(0.75)
        .strokeColor('#e4e4e7')
        .stroke();
      doc.moveDown(0.45);
    };

    // Participants
    sectionHeader(`Participants (${participants.length})`);
    doc
      .fillColor('#27272a')
      .font('Helvetica')
      .fontSize(10)
      .text(
        participants.length > 0
          ? participants.join('  •  ')
          : 'No participants recorded',
        { width: pageWidth }
      );

    // Executive Summary
    sectionHeader('Executive Summary');
    doc
      .fillColor('#18181b')
      .font('Helvetica')
      .fontSize(10.5)
      .text(
        notes?.summary || 'Full meeting transcript captured below.',
        { width: pageWidth, lineGap: 2 }
      );

    // Discussion Points
    if (notes && notes.discussionPoints.length > 0) {
      sectionHeader('Key Discussion Points');
      for (const pt of notes.discussionPoints) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        doc
          .fillColor('#18181b')
          .font('Helvetica')
          .fontSize(10)
          .text(`•  ${pt}`, { width: pageWidth, indent: 6, lineGap: 1.5 });
      }
    }

    // Decisions
    if (notes && notes.decisions.length > 0) {
      sectionHeader('Decisions');
      for (const d of notes.decisions) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        doc
          .fillColor('#18181b')
          .font('Helvetica')
          .fontSize(10)
          .text(`✓  ${d.text}`, { width: pageWidth, indent: 6, lineGap: 1.5 });
      }
    }

    // Action Items
    if (notes && notes.actionItems.length > 0) {
      sectionHeader('Action Items');
      for (const a of notes.actionItems) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        const meta = [
          a.owner ? `Owner: ${a.owner}` : null,
          a.deadline ? `Due: ${a.deadline}` : null,
        ]
          .filter(Boolean)
          .join(' | ');
        doc
          .fillColor('#18181b')
          .font('Helvetica-Bold')
          .fontSize(10)
          .text(`•  ${a.task}`, { width: pageWidth, indent: 6 });
        if (meta) {
          doc
            .fillColor('#52525b')
            .font('Helvetica')
            .fontSize(9)
            .text(meta, { width: pageWidth, indent: 18 });
        }
      }
    }

    // Unresolved Questions
    if (notes && notes.unresolvedQuestions.length > 0) {
      sectionHeader('Unresolved Questions');
      for (const q of notes.unresolvedQuestions) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        doc
          .fillColor('#18181b')
          .font('Helvetica')
          .fontSize(10)
          .text(`?  ${q.question}`, { width: pageWidth, indent: 6, lineGap: 1.5 });
      }
    }

    // In-Call Chat
    if (bot && bot.chatMessages.length > 0) {
      sectionHeader(`In-Call Chat (${bot.chatMessages.length})`);
      for (const c of bot.chatMessages) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        doc
          .fillColor('#312e81')
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .text(`${c.sender}: `, { continued: true, width: pageWidth })
          .fillColor('#18181b')
          .font('Helvetica')
          .text(c.text);
      }
    }

    // Full Transcript
    sectionHeader(`Full Transcript (${meeting.segments.length} segments)`);
    if (meeting.segments.length === 0) {
      doc
        .fillColor('#71717a')
        .font('Helvetica')
        .fontSize(10)
        .text('No transcript segments recorded.');
    } else {
      for (const seg of meeting.segments) {
        if (doc.y > doc.page.height - 65) doc.addPage();
        doc
          .fillColor('#71717a')
          .font('Courier')
          .fontSize(8.5)
          .text(`[${formatSec(seg.startTime)}] `, { continued: true, width: pageWidth })
          .fillColor('#312e81')
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .text(`${seg.speakerName}: `, { continued: true })
          .fillColor('#18181b')
          .font('Helvetica')
          .text(seg.text, { lineGap: 1.5 });
      }
    }

    doc.end();
  });
}
