export interface CalendarAttendee {
  email: string;
  name: string | null;
  responseStatus?: string;
  organizer?: boolean;
}

export interface CalendarEvent {
  uid: string;
  title: string;
  startTime: string;
  endTime: string | null;
  meetingUrl: string | null;
  description: string | null;
  attendees: CalendarAttendee[];
}

function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const unfolded: string[] = [];
  for (const line of lines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function parseIcsDate(val: string): Date | null {
  const clean = val.trim();
  // Format: 20261204T123000Z or 20261204T123000
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) {
    const d = new Date(clean);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const [, y, mo, d, h = '00', mi = '00', s = '00', z] = m;
  if (z === 'Z') {
    return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)));
  }
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
}

function extractMeetingUrl(text: string): string | null {
  const match = text.match(
    /https:\/\/(?:meet\.google\.com\/[a-z-]+|[\w.-]*zoom\.us\/[jw]\/[^\s\\]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s\\]+)/i
  );
  return match ? match[0] : null;
}

function unescapeIcsText(text: string): string {
  return text
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

export function parseIcsEvents(icsContent: string, windowDays = 14): CalendarEvent[] {
  const lines = unfoldIcsLines(icsContent);
  const events: CalendarEvent[] = [];
  let inEvent = false;
  let uid = '';
  let summary = '';
  let dtstart = '';
  let dtend = '';
  let location = '';
  let description = '';
  let attendees: CalendarAttendee[] = [];

  const now = Date.now();
  const minMs = now - windowDays * 24 * 60 * 60 * 1000;
  const maxMs = now + windowDays * 24 * 60 * 60 * 1000;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      uid = '';
      summary = '';
      dtstart = '';
      dtend = '';
      location = '';
      description = '';
      attendees = [];
      continue;
    }

    if (line === 'END:VEVENT') {
      inEvent = false;
      const start = parseIcsDate(dtstart);
      if (start && summary) {
        const ms = start.getTime();
        if (ms >= minMs && ms <= maxMs) {
          const end = dtend ? parseIcsDate(dtend) : null;
          const combined = `${location}\n${description}`;
          events.push({
            uid: uid || `${summary}_${dtstart}`,
            title: unescapeIcsText(summary),
            startTime: start.toISOString(),
            endTime: end ? end.toISOString() : null,
            meetingUrl: extractMeetingUrl(combined),
            description: description ? unescapeIcsText(description).slice(0, 300) : null,
            attendees,
          });
        }
      }
      continue;
    }

    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx).split(';')[0].toUpperCase();
    const val = line.slice(colonIdx + 1);

    if (keyPart === 'UID') uid = val;
    else if (keyPart === 'SUMMARY') summary = val;
    else if (keyPart === 'DTSTART') dtstart = val;
    else if (keyPart === 'DTEND') dtend = val;
    else if (keyPart === 'LOCATION') location = val;
    else if (keyPart === 'DESCRIPTION') description = val;
    else if (keyPart === 'ATTENDEE' || keyPart === 'ORGANIZER') {
      const email = val.replace(/^mailto:/i, '').trim().toLowerCase();
      if (email && email.includes('@') && !email.endsWith('resource.calendar.google.com')) {
        const cnMatch = line.slice(0, colonIdx).match(/CN=([^;:]+)/i);
        const partstatMatch = line.slice(0, colonIdx).match(/PARTSTAT=([^;:]+)/i);
        const name = cnMatch ? unescapeIcsText(cnMatch[1].replace(/^"|"$/g, '')) : null;
        if (!attendees.some((a) => a.email === email)) {
          attendees.push({
            email,
            name,
            responseStatus: partstatMatch ? partstatMatch[1].toLowerCase() : undefined,
            organizer: keyPart === 'ORGANIZER',
          });
        }
      }
    }
  }

  return events.sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  );
}
