import { db } from '../db.js';
import { CalendarAttendee, CalendarEvent, parseIcsEvents } from './ics.js';
import { config } from '../config.js';
export type { CalendarAttendee, CalendarEvent } from './ics.js';
import { getValidGoogleAccessToken } from '../auth/google.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS calendar_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    ics_url TEXT,
    reminder_email TEXT,
    lead_minutes INTEGER NOT NULL DEFAULT 2,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sent_reminders (
    event_uid TEXT PRIMARY KEY,
    sent_at TEXT NOT NULL
  );
`);

export interface CalendarSettings {
  icsUrl: string;
  reminderEmail: string;
  leadMinutes: number;
}

export function getCalendarSettings(): CalendarSettings {
  const row = db
    .prepare(`SELECT ics_url, reminder_email, lead_minutes FROM calendar_settings WHERE id = 1`)
    .get() as
    | { ics_url: string | null; reminder_email: string | null; lead_minutes: number }
    | undefined;

  return {
    icsUrl: row?.ics_url || '',
    reminderEmail: row?.reminder_email || '',
    leadMinutes: row?.lead_minutes ?? 2,
  };
}

export function saveCalendarSettings(input: CalendarSettings): CalendarSettings {
  const now = new Date().toISOString();
  db.prepare(
    `
    INSERT INTO calendar_settings (id, ics_url, reminder_email, lead_minutes, updated_at)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      ics_url = excluded.ics_url,
      reminder_email = excluded.reminder_email,
      lead_minutes = excluded.lead_minutes,
      updated_at = excluded.updated_at
    `
  ).run(input.icsUrl.trim(), input.reminderEmail.trim(), input.leadMinutes, now);
  return getCalendarSettings();
}

export async function fetchUpcomingEvents(): Promise<CalendarEvent[]> {
  const settings = getCalendarSettings();
  if (!settings.icsUrl) return [];

  const res = await fetch(settings.icsUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch calendar ICS (${res.status})`);
  }
  const text = await res.text();
  return parseIcsEvents(text, 14);
}

export async function fetchGoogleCalendarEvents(userId: string): Promise<{
  events: CalendarEvent[];
  error?: string;
}> {
  const token = await getValidGoogleAccessToken(userId);
  if (!token) {
    return { events: [], error: 'Google session expired. Please sign in again.' };
  }

  // Fetch 14 days back (for past meetings/history) and 14 days ahead
  const timeMin = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const timeMax = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const params = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '100',
  });

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) {
    const errBody = await res.text().catch(() => res.statusText);
    return {
      events: [],
      error: `Google Calendar API (${res.status}): ${errBody.slice(0, 200)}`,
    };
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      description?: string;
      hangoutLink?: string;
      location?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      organizer?: { email?: string; displayName?: string; self?: boolean };
      attendees?: Array<{
        email?: string;
        displayName?: string;
        responseStatus?: string;
        organizer?: boolean;
        resource?: boolean;
      }>;
    }>;
  };

  const events = (data.items || [])
    .filter((item) => item.start?.dateTime || item.start?.date)
    .map((item) => {
      const combined = `${item.hangoutLink || ''}\n${item.location || ''}\n${item.description || ''}`;
      const match = combined.match(
        /https:\/\/(?:meet\.google\.com\/[a-z-]+|[\w.-]*zoom\.us\/[jw]\/[^\s]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s]+)/i
      );
      const attendees: CalendarAttendee[] = [];
      for (const att of item.attendees || []) {
        if (att.resource || !att.email) continue;
        const email = att.email.trim().toLowerCase();
        if (email.endsWith('resource.calendar.google.com')) continue;
        attendees.push({
          email,
          name: att.displayName || null,
          responseStatus: att.responseStatus,
          organizer: Boolean(att.organizer),
        });
      }
      if (item.organizer?.email) {
        const orgEmail = item.organizer.email.trim().toLowerCase();
        if (
          !orgEmail.endsWith('resource.calendar.google.com') &&
          !attendees.some((a) => a.email === orgEmail)
        ) {
          attendees.unshift({
            email: orgEmail,
            name: item.organizer.displayName || null,
            organizer: true,
          });
        }
      }
      return {
        uid: item.id,
        title: item.summary || 'Untitled Meeting',
        startTime: item.start?.dateTime || item.start?.date || new Date().toISOString(),
        endTime: item.end?.dateTime || item.end?.date || null,
        meetingUrl: item.hangoutLink || (match ? match[0] : null),
        description: item.description ? item.description.slice(0, 300) : null,
        attendees,
      };
    });

  return { events };
}

export async function sendMeetingReminderEmail(input: {
  to: string;
  eventTitle: string;
  startTime: string;
  launchUrl: string;
  meetingUrl?: string | null;
}): Promise<{ sent: boolean; provider: string; note?: string }> {
  const resendKey = process.env.RESEND_API_KEY || '';
  const fromEmail = process.env.REMINDER_FROM_EMAIL || 'Vinxa <onboarding@resend.dev>';

  const html = `
    <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#09090b;color:#f4f4f5;border-radius:12px;">
      <h2 style="margin:0 0 8px;color:#fff;">Meeting Starting Soon</h2>
      <p style="margin:0 0 16px;color:#a1a1aa;"><strong>${input.eventTitle}</strong> starts at ${new Date(
        input.startTime
      ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</p>
      <a href="${input.launchUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;">
        Start Transcribing in Vinxa
      </a>
      ${
        input.meetingUrl
          ? `<p style="margin:16px 0 0;font-size:13px;color:#a1a1aa;">Call link: <a href="${input.meetingUrl}" style="color:#818cf8;">${input.meetingUrl}</a></p>`
          : ''
      }
    </div>
  `;

  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [input.to],
        subject: `Starting soon: ${input.eventTitle} — Start Transcribing`,
        html,
      }),
    });
    if (!res.ok) {
      throw new Error(`Resend error: ${await res.text()}`);
    }
    return { sent: true, provider: 'resend' };
  }

  return {
    sent: false,
    provider: 'none',
    note: `Email preview ready for ${input.to}. Add RESEND_API_KEY in .env to send live emails.`,
  };
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startReminderScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(async () => {
    try {
      const settings = getCalendarSettings();
      if (!settings.icsUrl || !settings.reminderEmail) return;
      const events = await fetchUpcomingEvents();
      const now = Date.now();
      const leadMs = settings.leadMinutes * 60 * 1000;

      for (const ev of events) {
        const startMs = new Date(ev.startTime).getTime();
        if (startMs >= now - 60_000 && startMs <= now + leadMs) {
          const already = db
            .prepare(`SELECT event_uid FROM sent_reminders WHERE event_uid = ?`)
            .get(ev.uid);
          if (already) continue;

          const launchUrl = `${config.appUrl.replace(/\/$/, '')}/?title=${encodeURIComponent(
            ev.title
          )}&source=both`;
          await sendMeetingReminderEmail({
            to: settings.reminderEmail,
            eventTitle: ev.title,
            startTime: ev.startTime,
            launchUrl,
            meetingUrl: ev.meetingUrl,
          });
          db.prepare(
            `INSERT OR IGNORE INTO sent_reminders (event_uid, sent_at) VALUES (?, ?)`
          ).run(ev.uid, new Date().toISOString());
        }
      }
    } catch {
      // Ignore background poll errors
    }
  }, 60_000);
}
