import {
  fetchGoogleCalendarEvents,
  fetchUpcomingEvents,
  type CalendarEvent,
} from '../calendar/service.js';
import {
  findActiveBotByMeetingUrl,
  hasAutoJoinedEvent,
  listConnectedGoogleUserIds,
  markAutoJoinedEvent,
  normalizeMeetingUrl,
} from '../db.js';
import { launchMeetBot } from './manager.js';

let botSchedulerTimer: NodeJS.Timeout | null = null;

async function processCalendarEventsForAutoJoin(
  events: CalendarEvent[],
  fallbackHostEmail?: string | null
): Promise<void> {
  const now = Date.now();
  // Auto-join when meeting starts (60s before start up to 10 min after start)
  const preStartMs = 60_000;
  const postStartMs = 10 * 60_000;

  for (const ev of events) {
    if (!ev.meetingUrl) continue;
    const startMs = new Date(ev.startTime).getTime();
    if (Number.isNaN(startMs)) continue;
    if (now < startMs - preStartMs || now > startMs + postStartMs) continue;

    const normUrl = normalizeMeetingUrl(ev.meetingUrl);
    const eventKey = `${normUrl}::${new Date(startMs).toISOString().slice(0, 16)}`;
    if (hasAutoJoinedEvent(eventKey)) {
      // Never re-launch an already auto-joined event; only merge attendees if it's still active
      if (findActiveBotByMeetingUrl(normUrl)) {
        await launchMeetBot({
          meetingUrl: normUrl,
          title: ev.title,
          hostEmail: fallbackHostEmail ?? null,
          attendees: ev.attendees || [],
          autoSendReport: true,
        });
      }
      continue;
    }

    const organizerEmail =
      ev.attendees?.find((a) => a.organizer)?.email || fallbackHostEmail || null;

    const session = await launchMeetBot({
      meetingUrl: normUrl,
      title: ev.title,
      hostEmail: organizerEmail,
      attendees: ev.attendees || [],
      autoSendReport: true,
    });
    markAutoJoinedEvent(eventKey, session.id);
    console.log(
      `[AutoBot] Scheduled join for "${ev.title}" (${normUrl}) -> bot ${session.id}`
    );
  }
}

export function startAutoBotScheduler(): void {
  if (botSchedulerTimer) return;

  const runTick = async () => {
    try {
      // 1. Check all signed-in Google Calendar users
      const users = listConnectedGoogleUserIds();
      for (const u of users) {
        const { events } = await fetchGoogleCalendarEvents(u.id);
        await processCalendarEventsForAutoJoin(events, u.email);
      }

      // 2. Check configured ICS calendar feed
      const icsEvents = await fetchUpcomingEvents();
      await processCalendarEventsForAutoJoin(icsEvents, null);
    } catch {
      // Ignore transient scheduler errors
    }
  };

  // Run immediately once on startup, then every 30s
  void runTick();
  botSchedulerTimer = setInterval(() => {
    void runTick();
  }, 30_000);
}
