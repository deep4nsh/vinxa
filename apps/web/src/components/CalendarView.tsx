'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Bot,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Mail,
  Radio,
  RefreshCw,
  Send,
  Settings,
  Square,
  Users,
  Video,
  X,
} from 'lucide-react';
import type { AudioSourceMode, BotAttendee, BotSession, Meeting } from '@vinxa/shared';
import { API_URL, authHeaders, getApiUrl } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { detectPlatformFromText } from '@/hooks/useAudioRecorder';
import { SendReportModal } from '@/components/SendReportModal';

export interface CalendarEventItem {
  uid: string;
  title: string;
  startTime: string;
  endTime: string | null;
  meetingUrl: string | null;
  description: string | null;
  attendees?: BotAttendee[];
}

interface CalendarViewProps {
  googleConnected: boolean;
  events: CalendarEventItem[];
  meetings: Meeting[];
  icsUrl: string;
  reminderEmail: string;
  leadMinutes: number;
  calendarError?: string | null;
  onSaveSettings: (s: {
    icsUrl: string;
    reminderEmail: string;
    leadMinutes: number;
  }) => Promise<void>;
  onRefresh: () => Promise<void>;
  onStartRecording: (title: string, source: AudioSourceMode) => void;
  onSelectMeeting: (meetingId: string) => void;
  onSendReminderEmail: (ev: CalendarEventItem) => Promise<void>;
}

const HOURS = Array.from({ length: 14 }, (_, i) => i + 8); // 8 AM to 9 PM

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Monday start
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

interface ClusterItem {
  id: string;
  kind: 'event' | 'meeting';
  topPx: number;
  heightPx: number;
  event?: CalendarEventItem;
  meeting?: Meeting;
}

interface DayCluster {
  id: string;
  topPx: number;
  heightPx: number;
  items: ClusterItem[];
}

function groupDayClusters(
  dayEvents: CalendarEventItem[],
  dayMeetings: Meeting[]
): DayCluster[] {
  const raw: ClusterItem[] = [];

  for (const ev of dayEvents) {
    const start = new Date(ev.startTime);
    const end = ev.endTime
      ? new Date(ev.endTime)
      : new Date(start.getTime() + 45 * 60 * 1000);
    const startHour = start.getHours() + start.getMinutes() / 60;
    const durationHrs = Math.max(
      0.5,
      (end.getTime() - start.getTime()) / (60 * 60 * 1000)
    );
    raw.push({
      id: `ev_${ev.uid}`,
      kind: 'event',
      topPx: Math.max(0, (startHour - 8) * 64),
      heightPx: Math.max(38, durationHrs * 64),
      event: ev,
    });
  }

  for (const m of dayMeetings) {
    const start = new Date(m.startedAt);
    const startHour = start.getHours() + start.getMinutes() / 60;
    const durationHrs = Math.max(0.55, (m.durationSec || 1800) / 3600);
    raw.push({
      id: `mtg_${m.id}`,
      kind: 'meeting',
      topPx: Math.max(0, (startHour - 8) * 64),
      heightPx: Math.max(40, durationHrs * 64),
      meeting: m,
    });
  }

  raw.sort((a, b) => a.topPx - b.topPx || b.heightPx - a.heightPx);

  const clusters: DayCluster[] = [];
  for (const item of raw) {
    const last = clusters[clusters.length - 1];
    if (last && item.topPx < last.topPx + last.heightPx) {
      last.items.push(item);
      last.heightPx = Math.max(
        last.heightPx,
        item.topPx + item.heightPx - last.topPx
      );
    } else {
      clusters.push({
        id: item.id,
        topPx: item.topPx,
        heightPx: item.heightPx,
        items: [item],
      });
    }
  }

  return clusters;
}

export function CalendarView({
  googleConnected,
  events,
  meetings,
  icsUrl,
  reminderEmail,
  leadMinutes,
  calendarError,
  onSaveSettings,
  onRefresh,
  onStartRecording,
  onSelectMeeting,
  onSendReminderEmail,
}: CalendarViewProps) {
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [viewMode, setViewMode] = useState<'day' | 'week' | 'agenda'>('week');
  const [showMiniMonth, setShowMiniMonth] = useState(false);
  const [miniMonthCursor, setMiniMonthCursor] = useState<Date>(() => new Date());
  const [showSettings, setShowSettings] = useState(
    !googleConnected && !icsUrl
  );
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventItem | null>(
    null
  );
  const [activeClusterKey, setActiveClusterKey] = useState<{
    dayIso: string;
    clusterId: string;
  } | null>(null);
  const [draftIcs, setDraftIcs] = useState(icsUrl);
  const [draftEmail, setDraftEmail] = useState(reminderEmail);
  const [draftLead, setDraftLead] = useState(leadMinutes);
  const [selectedProvider, setSelectedProvider] = useState<
    'outlook' | 'apple' | 'other' | null
  >(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [botSessions, setBotSessions] = useState<BotSession[]>([]);
  const [botUrlInput, setBotUrlInput] = useState('');
  const [botTitleInput, setBotTitleInput] = useState('');
  const [botBusy, setBotBusy] = useState(false);
  const [botBanner, setBotBanner] = useState<string | null>(null);
  const [reportModalBot, setReportModalBot] = useState<BotSession | null>(null);

  const loadBotSessions = async () => {
    try {
      const res = await fetch(`${API_URL}/api/bot/sessions`, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (res.ok) {
        const data = (await res.json()) as BotSession[];
        setBotSessions(data);
      }
    } catch {
      // Ignore transient poll errors
    }
  };

  useEffect(() => {
    void loadBotSessions();
    const timer = setInterval(() => {
      void loadBotSessions();
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  const handleSendBot = async (
    meetingUrl: string,
    title?: string,
    attendees?: BotAttendee[]
  ) => {
    if (!meetingUrl.trim()) return;
    setBotBusy(true);
    setBotBanner(null);
    try {
      const res = await fetch(`${API_URL}/api/bot/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          meetingUrl: meetingUrl.trim(),
          title: title?.trim() || undefined,
          attendees: attendees || [],
          autoSendReport: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBotBanner(data?.error?.formErrors?.[0] || data?.error || 'Failed to launch bot');
        return;
      }
      setBotUrlInput('');
      setBotTitleInput('');
      setBotBanner(`Bot joining "${data.title}"…`);
      await loadBotSessions();
    } catch (err) {
      setBotBanner(err instanceof Error ? err.message : 'Failed to launch bot');
    } finally {
      setBotBusy(false);
    }
  };

  const handleLeaveBot = async (botId: string) => {
    setBotBusy(true);
    try {
      await fetch(`${API_URL}/api/bot/sessions/${botId}/leave`, {
        method: 'POST',
        headers: authHeaders(),
        credentials: 'include',
      });
      await loadBotSessions();
      await onRefresh();
    } finally {
      setBotBusy(false);
    }
  };

  const handleBotLogin = async () => {
    setBotBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/bot/login`, {
        method: 'POST',
        headers: authHeaders(),
        credentials: 'include',
      });
      const data = await res.json();
      setBotBanner(
        res.ok
          ? data.message || 'Bot Chrome window opened — sign into Google there.'
          : data.error || 'Failed to open bot login window'
      );
    } finally {
      setBotBusy(false);
    }
  };

  const handleSendBotReport = async (botId: string) => {
    setBotBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/bot/sessions/${botId}/send-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.sent) {
        setBotBanner(`Report sent to: ${data.recipients.join(', ')}`);
      } else {
        setBotBanner(data.note || 'Report preview generated.');
      }
      await loadBotSessions();
    } finally {
      setBotBusy(false);
    }
  };

  const weekStart = useMemo(() => startOfWeek(selectedDate), [selectedDate]);

  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(weekStart.getDate() + i);
        return d;
      }),
    [weekStart]
  );

  const eventDatesSet = useMemo(() => {
    const s = new Set<string>();
    for (const ev of events) s.add(dateKey(new Date(ev.startTime)));
    return s;
  }, [events]);

  const meetingDatesSet = useMemo(() => {
    const s = new Set<string>();
    for (const m of meetings) s.add(dateKey(new Date(m.startedAt)));
    return s;
  }, [meetings]);

  const miniMonthDays = useMemo(() => {
    const year = miniMonthCursor.getFullYear();
    const month = miniMonthCursor.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const gridStart = new Date(year, month, 1 - startOffset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      return d;
    });
  }, [miniMonthCursor]);

  const [today, setToday] = useState<Date>(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setToday(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const nowHours = today.getHours() + today.getMinutes() / 60;
  const nowTopPx =
    nowHours >= 8 && nowHours <= 22 ? (nowHours - 8) * 64 : null;

  const jumpToDate = (d: Date, switchToDay = false) => {
    setSelectedDate(d);
    setMiniMonthCursor(d);
    if (switchToDay) setViewMode('day');
    setShowMiniMonth(false);
  };

  const stepNavigation = (dir: -1 | 1) => {
    const next = new Date(selectedDate);
    next.setDate(next.getDate() + (viewMode === 'day' ? dir : dir * 7));
    jumpToDate(next);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const selectedDayEvents = useMemo(
    () => events.filter((ev) => isSameDay(new Date(ev.startTime), selectedDate)),
    [events, selectedDate]
  );

  const selectedDayMeetings = useMemo(
    () => meetings.filter((m) => isSameDay(new Date(m.startedAt), selectedDate)),
    [meetings, selectedDate]
  );

  const activeCluster = useMemo(() => {
    if (!activeClusterKey) return null;
    const targetDay = new Date(activeClusterKey.dayIso);
    const dayEvs = events.filter((ev) =>
      isSameDay(new Date(ev.startTime), targetDay)
    );
    const dayMtgs = meetings.filter((m) =>
      isSameDay(new Date(m.startedAt), targetDay)
    );
    const clusters = groupDayClusters(dayEvs, dayMtgs);
    return (
      clusters.find((c) => c.id === activeClusterKey.clusterId) ||
      clusters.find((c) => c.items.length > 1) ||
      null
    );
  }, [activeClusterKey, events, meetings]);

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden bg-zinc-950">
      {/* Calendar Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/50 px-6 py-3.5">
        <div className="flex items-center gap-3">
          <CalendarIcon className="h-5 w-5 text-indigo-400" />
          <button
            onClick={() => {
              setMiniMonthCursor(selectedDate);
              setShowMiniMonth((v) => !v);
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-base font-bold text-white hover:bg-zinc-800 transition"
            title="Jump to any date"
          >
            <span>
              {selectedDate.toLocaleDateString([], {
                month: 'long',
                year: 'numeric',
              })}
            </span>
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
            <button
              onClick={() => stepNavigation(-1)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title={viewMode === 'day' ? 'Previous day' : 'Previous week'}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => jumpToDate(new Date())}
              className="rounded px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              Today
            </button>
            <button
              onClick={() => stepNavigation(1)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title={viewMode === 'day' ? 'Next day' : 'Next week'}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {icsUrl ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200">
              <CheckCircle2 className="h-3 w-3 text-indigo-400" />
              <span>Following Custom Calendar (.ics)</span>
              {googleConnected && (
                <button
                  onClick={async () => {
                    setDraftIcs('');
                    await onSaveSettings({
                      icsUrl: '',
                      reminderEmail: draftEmail,
                      leadMinutes: draftLead,
                    });
                  }}
                  className="ml-1 underline hover:text-white"
                  title="Clear .ics link and switch back to Google Calendar"
                >
                  Use Google
                </button>
              )}
            </span>
          ) : googleConnected ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              <span>Google Calendar Synced</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                window.location.href = `${getApiUrl()}/api/auth/google`;
              }}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-zinc-200 transition"
            >
              Connect Google Calendar
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
            <button
              onClick={() => setViewMode('day')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'day'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Day
            </button>
            <button
              onClick={() => setViewMode('week')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'week'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Week
            </button>
            <button
              onClick={() => setViewMode('agenda')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'agenda'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Agenda
            </button>
          </div>

          <button
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
            title="Refresh calendar"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={() => setShowSettings((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              showSettings
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
            }`}
            title="Calendar & Reminder Settings"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>Settings</span>
          </button>
        </div>
      </header>

      {/* Mini Month Date Picker Popover */}
      {showMiniMonth && (
        <div className="absolute left-6 top-16 z-30 w-72 rounded-2xl border border-zinc-800 bg-zinc-900 p-4 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <button
              onClick={() => {
                const prev = new Date(miniMonthCursor);
                prev.setMonth(prev.getMonth() - 1);
                setMiniMonthCursor(prev);
              }}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold text-white">
              {miniMonthCursor.toLocaleDateString([], {
                month: 'long',
                year: 'numeric',
              })}
            </span>
            <button
              onClick={() => {
                const next = new Date(miniMonthCursor);
                next.setMonth(next.getMonth() + 1);
                setMiniMonthCursor(next);
              }}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-semibold text-zinc-500">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, idx) => (
              <div key={idx} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {miniMonthDays.map((d) => {
              const inMonth = d.getMonth() === miniMonthCursor.getMonth();
              const isSelected = isSameDay(d, selectedDate);
              const isToday = isSameDay(d, today);
              const key = dateKey(d);
              const hasEvent = eventDatesSet.has(key);
              const hasMeeting = meetingDatesSet.has(key);

              return (
                <button
                  key={d.toISOString()}
                  onClick={() => jumpToDate(d, true)}
                  className={`relative flex flex-col items-center justify-center rounded-lg py-1.5 transition ${
                    isSelected
                      ? 'bg-indigo-600 font-bold text-white'
                      : isToday
                        ? 'border border-indigo-500/60 text-indigo-300'
                        : inMonth
                          ? 'text-zinc-200 hover:bg-zinc-800'
                          : 'text-zinc-600 hover:bg-zinc-800/40'
                  }`}
                >
                  <span>{d.getDate()}</span>
                  {(hasEvent || hasMeeting) && (
                    <span className="mt-0.5 flex gap-0.5">
                      {hasEvent && (
                        <span className="h-1 w-1 rounded-full bg-indigo-400" />
                      )}
                      {hasMeeting && (
                        <span className="h-1 w-1 rounded-full bg-emerald-400" />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Optional Error / API Enablement Notice */}
      {calendarError && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-6 py-2.5 text-xs text-amber-200">
          {calendarError}
        </div>
      )}

      {/* Collapsible Settings & Provider Picker Drawer */}
      {showSettings && (
        <div className="border-b border-zinc-800 bg-zinc-900/80 px-6 py-5">
          <div className="mx-auto max-w-4xl space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Connect a Calendar Provider
              </span>
              <button
                onClick={() => setShowSettings(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Branded Calendar Provider Buttons */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Google Calendar */}
              <a
                href="#connect-google"
                onClick={async (e) => {
                  e.preventDefault();
                  if (googleConnected && icsUrl) {
                    setDraftIcs('');
                    await onSaveSettings({
                      icsUrl: '',
                      reminderEmail: draftEmail,
                      leadMinutes: draftLead,
                    });
                    setSelectedProvider(null);
                    setStatusMsg('Switched to Google Calendar.');
                    return;
                  }
                  window.location.href = `${getApiUrl()}/api/auth/google`;
                }}
                className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                  googleConnected && !icsUrl
                    ? 'border-emerald-500/50 bg-emerald-500/10'
                    : 'border-zinc-700 bg-zinc-950/80 hover:border-indigo-500/50 hover:bg-zinc-900'
                }`}
              >
                <svg className="h-7 w-7 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    Google Calendar
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    {googleConnected && !icsUrl
                      ? 'Connected'
                      : googleConnected
                        ? 'Click to switch'
                        : '1-click OAuth'}
                  </div>
                </div>
              </a>

              {/* Microsoft Outlook */}
              <button
                type="button"
                onClick={() =>
                  setSelectedProvider((p) => (p === 'outlook' ? null : 'outlook'))
                }
                className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                  selectedProvider === 'outlook'
                    ? 'border-sky-500 bg-sky-500/10'
                    : 'border-zinc-700 bg-zinc-950/80 hover:border-sky-500/50 hover:bg-zinc-900'
                }`}
              >
                <svg className="h-7 w-7 shrink-0" viewBox="0 0 24 24">
                  <path fill="#0078D4" d="M2 5.5L13 3v18L2 18.5v-13z" />
                  <path
                    fill="#28A8EA"
                    d="M13 6h9v12h-9V6z"
                    opacity="0.85"
                  />
                  <circle cx="7.5" cy="12" r="2.8" fill="#fff" />
                </svg>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    Microsoft Outlook
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    Office 365 & Live
                  </div>
                </div>
              </button>

              {/* Apple iCloud Calendar */}
              <button
                type="button"
                onClick={() =>
                  setSelectedProvider((p) => (p === 'apple' ? null : 'apple'))
                }
                className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                  selectedProvider === 'apple'
                    ? 'border-rose-500 bg-rose-500/10'
                    : 'border-zinc-700 bg-zinc-950/80 hover:border-rose-500/50 hover:bg-zinc-900'
                }`}
              >
                <svg className="h-7 w-7 shrink-0" viewBox="0 0 24 24">
                  <rect width="20" height="20" x="2" y="2" rx="4" fill="#fff" />
                  <rect width="20" height="6" x="2" y="2" rx="4" fill="#EF4444" />
                  <text
                    x="12"
                    y="18"
                    textAnchor="middle"
                    fontSize="9"
                    fontWeight="bold"
                    fill="#18181b"
                  >
                    31
                  </text>
                </svg>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    Apple Calendar
                  </div>
                  <div className="text-[10px] text-zinc-400">iCloud Sync</div>
                </div>
              </button>

              {/* Notion / Cal.com / Other */}
              <button
                type="button"
                onClick={() =>
                  setSelectedProvider((p) => (p === 'other' ? null : 'other'))
                }
                className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                  selectedProvider === 'other'
                    ? 'border-indigo-500 bg-indigo-500/10'
                    : 'border-zinc-700 bg-zinc-950/80 hover:border-indigo-500/50 hover:bg-zinc-900'
                }`}
              >
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-300">
                  <CalendarIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    Notion / Cal.com
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    Any .ics Calendar
                  </div>
                </div>
              </button>
            </div>

            {/* Guided step only when user clicks Outlook / Apple / Other */}
            {selectedProvider && (
              <div className="rounded-xl border border-zinc-700 bg-zinc-950/90 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300">
                  <span>
                    {selectedProvider === 'outlook'
                      ? 'In Outlook Calendar → Settings → Shared calendars → Publish a calendar → Copy ICS link:'
                      : selectedProvider === 'apple'
                        ? 'In iCloud Calendar → Share icon next to calendar → Public Calendar → Copy Link:'
                        : 'Paste the calendar subscription (.ics) link from Notion, Cal.com, or Fastmail:'}
                  </span>
                  <a
                    href={
                      selectedProvider === 'outlook'
                        ? 'https://outlook.live.com/calendar/0/options/calendar/SharedCalendars'
                        : selectedProvider === 'apple'
                          ? 'https://www.icloud.com/calendar/'
                          : 'https://app.cal.com/'
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-400 hover:underline"
                  >
                    <span>Open {selectedProvider}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="flex gap-2">
                  <input
                    value={draftIcs}
                    onChange={(e) => setDraftIcs(e.target.value)}
                    placeholder="Paste calendar link here..."
                    className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <button
                    onClick={async () => {
                      await onSaveSettings({
                        icsUrl: draftIcs,
                        reminderEmail: draftEmail,
                        leadMinutes: draftLead,
                      });
                      setStatusMsg('Calendar connected & synced!');
                      setSelectedProvider(null);
                      setTimeout(() => setStatusMsg(null), 3000);
                    }}
                    className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    Connect
                  </button>
                </div>
              </div>
            )}

            {/* Reminder Preferences */}
            <div className="flex flex-wrap items-end gap-3 border-t border-zinc-800 pt-3">
              <div className="min-w-[200px] flex-1">
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Reminder Email
                </label>
                <input
                  type="email"
                  value={draftEmail}
                  onChange={(e) => setDraftEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div className="w-36">
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Notify Before (min)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={draftLead}
                  onChange={(e) => setDraftLead(Number(e.target.value) || 2)}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
              <button
                onClick={async () => {
                  await onSaveSettings({
                    icsUrl: draftIcs,
                    reminderEmail: draftEmail,
                    leadMinutes: draftLead,
                  });
                  setStatusMsg('Reminder preferences saved.');
                  setTimeout(() => setStatusMsg(null), 3000);
                }}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Save Preferences
              </button>
              <button
                onClick={async () => {
                  if (typeof Notification !== 'undefined') {
                    const perm = await Notification.requestPermission();
                    setStatusMsg(`Browser notifications: ${perm}`);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-700"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>Browser Alerts</span>
              </button>
              {statusMsg && (
                <span className="text-xs text-indigo-300">{statusMsg}</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Selected Calendar Event Quick Action Bar */}
      {selectedEvent && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-500/30 bg-indigo-500/10 px-6 py-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <span>{selectedEvent.title}</span>
              {(() => {
                const plat = detectPlatformFromText(
                  `${selectedEvent.meetingUrl || ''} ${selectedEvent.title}`
                );
                return plat ? (
                  <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
                    {plat}
                  </span>
                ) : null;
              })()}
            </div>
            <div className="text-xs text-indigo-200">
              {new Date(selectedEvent.startTime).toLocaleString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
              {selectedEvent.endTime &&
                ` – ${new Date(selectedEvent.endTime).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`}
              {selectedEvent.attendees && selectedEvent.attendees.length > 0 && (
                <span className="ml-2 inline-flex items-center gap-1 text-indigo-300">
                  • <Users className="h-3 w-3" /> {selectedEvent.attendees.length} members
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reminderEmail && (
              <button
                onClick={() => onSendReminderEmail(selectedEvent)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
              >
                <Mail className="h-3.5 w-3.5" />
                <span>Email Reminder</span>
              </button>
            )}
            {selectedEvent.meetingUrl && (
              <>
                <a
                  href={selectedEvent.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Join Call</span>
                </a>
                <button
                  disabled={botBusy}
                  onClick={() =>
                    handleSendBot(
                      selectedEvent.meetingUrl!,
                      selectedEvent.title,
                      selectedEvent.attendees
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Bot className="h-3.5 w-3.5" />
                  <span>Send Bot</span>
                </button>
              </>
            )}
            <button
              onClick={() => onStartRecording(selectedEvent.title, 'both')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>Start Transcribing</span>
            </button>
            <button
              onClick={() => setSelectedEvent(null)}
              className="p-1 text-zinc-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Meet Bot Quick Bar & Active Sessions */}
      <div className="border-b border-zinc-800/80 bg-zinc-900/50 px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <Bot className="h-4 w-4" />
            <span>Meet Bot</span>
          </div>
          <input
            type="url"
            value={botUrlInput}
            onChange={(e) => setBotUrlInput(e.target.value)}
            placeholder="Paste Google Meet URL (https://meet.google.com/...)"
            className="min-w-[260px] flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
          <input
            type="text"
            value={botTitleInput}
            onChange={(e) => setBotTitleInput(e.target.value)}
            placeholder="Meeting title (optional)"
            className="w-44 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            disabled={botBusy || !botUrlInput.trim()}
            onClick={() => handleSendBot(botUrlInput, botTitleInput)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Bot className="h-3.5 w-3.5" />
            <span>Send Bot to Meet</span>
          </button>
          <button
            disabled={botBusy}
            onClick={handleBotLogin}
            title="Open the bot Chrome window once to sign into a Google account"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            <span>Bot Google Sign-In</span>
          </button>
          {botBanner && (
            <span className="text-xs text-emerald-300">{botBanner}</span>
          )}
        </div>

        {botSessions.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {botSessions.slice(0, 6).map((b) => {
              const isActive =
                b.status === 'starting' ||
                b.status === 'joining' ||
                b.status === 'waiting_room' ||
                b.status === 'in_call';
              return (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs"
                >
                  <span className="font-medium text-white">{b.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      b.status === 'in_call'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : b.status === 'failed'
                          ? 'bg-rose-500/20 text-rose-300'
                          : isActive
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-zinc-800 text-zinc-300'
                    }`}
                  >
                    {b.status.replace('_', ' ')}
                  </span>
                  {b.participants.length > 0 && (
                    <span
                      className="inline-flex items-center gap-1 text-zinc-400"
                      title={b.participants.map((p) => p.name).join(', ')}
                    >
                      <Users className="h-3 w-3" />
                      {b.participants.length}:{' '}
                      {b.participants
                        .slice(0, 3)
                        .map((p) => p.name)
                        .join(', ')}
                      {b.participants.length > 3 ? ` +${b.participants.length - 3}` : ''}
                    </span>
                  )}
                  {b.error && (
                    <span className="text-rose-400" title={b.error}>
                      {b.error.slice(0, 60)}
                    </span>
                  )}
                  {isActive ? (
                    <button
                      disabled={botBusy}
                      onClick={() => handleLeaveBot(b.id)}
                      className="inline-flex items-center gap-1 rounded bg-rose-600/80 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500"
                    >
                      <Square className="h-2.5 w-2.5" />
                      <span>Leave & Finalize</span>
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={() => onSelectMeeting(b.meetingId)}
                        className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-800"
                      >
                        <FileText className="h-2.5 w-2.5" />
                        <span>Notes</span>
                      </button>
                      <button
                        disabled={botBusy}
                        onClick={() => setReportModalBot(b)}
                        className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-indigo-500"
                      >
                        <Send className="h-2.5 w-2.5" />
                        <span>
                          {b.reportSentAt
                            ? 'Resend PDF & Transcript'
                            : `Send Report (${b.attendees.length})`}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-950 px-6 py-2 text-[11px] text-zinc-400">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" />
            Google Calendar Event (click to transcribe)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            Vinxa Recorded Transcript (click to open notes)
          </span>
        </div>
        <span className="text-zinc-500">
          Tip: Click any date header or month title to jump to that day
        </span>
      </div>

      {/* Main Calendar Area */}
      {viewMode === 'day' ? (
        /* DAY VIEW */
        <div className="flex flex-1 overflow-hidden">
          <div className="flex-1 overflow-auto">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-800 bg-zinc-900/95 px-6 py-3 backdrop-blur">
              <div>
                <div className="text-xs font-medium uppercase text-indigo-300">
                  {selectedDate.toLocaleDateString([], { weekday: 'long' })}
                </div>
                <div className="text-lg font-bold text-white">
                  {selectedDate.toLocaleDateString([], {
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </div>
              </div>
              <button
                onClick={() =>
                  onStartRecording(
                    `Call – ${selectedDate.toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}`,
                    'both'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>Start New Recording</span>
              </button>
            </div>

            <div className="relative grid grid-cols-[64px_1fr]">
              <div>
                {HOURS.map((h) => (
                  <div
                    key={h}
                    className="h-16 border-b border-zinc-900 pr-2 pt-1 text-right text-[11px] text-zinc-500"
                  >
                    {h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}
                  </div>
                ))}
              </div>
              <div className="relative border-l border-zinc-800/60">
                {HOURS.map((h) => (
                  <div key={h} className="h-16 border-b border-zinc-900/80" />
                ))}

                {isSameDay(selectedDate, today) && nowTopPx !== null && (
                  <div
                    style={{ top: `${nowTopPx}px` }}
                    className="pointer-events-none absolute left-0 right-0 z-0 flex items-center opacity-75"
                  >
                    <span className="h-2 w-2 -ml-1 rounded-full bg-rose-500" />
                    <div className="h-[1.5px] flex-1 bg-rose-500" />
                  </div>
                )}

                {groupDayClusters(selectedDayEvents, selectedDayMeetings).map((cluster) => {
                  const first = cluster.items[0];
                  const extraCount = cluster.items.length - 1;
                  const isEvent = first.kind === 'event';
                  const title = isEvent
                    ? first.event!.title
                    : first.meeting!.title;
                  const timeStr = new Date(
                    isEvent ? first.event!.startTime : first.meeting!.startedAt
                  ).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <button
                      key={cluster.id}
                      onClick={() => {
                        if (extraCount > 0) {
                          setActiveClusterKey({
                            dayIso: selectedDate.toISOString(),
                            clusterId: cluster.id,
                          });
                        } else if (isEvent && first.event) {
                          setSelectedEvent(first.event);
                        } else if (first.meeting) {
                          onSelectMeeting(first.meeting.id);
                        }
                      }}
                      style={{
                        top: `${cluster.topPx}px`,
                        height: `${cluster.heightPx}px`,
                      }}
                      className={`absolute left-3 right-3 z-10 overflow-hidden rounded-xl border px-3 py-1.5 text-left shadow-md transition ${
                        isEvent
                          ? 'border-indigo-400/50 bg-zinc-900/95 ring-1 ring-indigo-500/20 hover:bg-indigo-950/90'
                          : 'border-emerald-400/50 bg-zinc-900/95 ring-1 ring-emerald-500/20 hover:bg-emerald-950/90'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`flex min-w-0 items-center gap-1.5 text-xs font-semibold ${
                            isEvent ? 'text-indigo-200' : 'text-emerald-200'
                          }`}
                        >
                          {isEvent ? (
                            first.event?.meetingUrl && (
                              <Video className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                            )
                          ) : (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          )}
                          <span className="truncate">{title}</span>
                        </div>
                        {extraCount > 0 && (
                          <span className="shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-500/40">
                            +{extraCount} more
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-[11px] ${
                          isEvent ? 'text-indigo-300/80' : 'text-emerald-300/80'
                        }`}
                      >
                        {timeStr}
                        {!isEvent && first.meeting
                          ? ` • ${formatTime(first.meeting.durationSec)}`
                          : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right-hand Day Summary Panel */}
          <aside className="hidden w-80 shrink-0 flex-col border-l border-zinc-800 bg-zinc-900/40 p-4 lg:flex overflow-y-auto">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {selectedDate.toLocaleDateString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              })}{' '}
              Summary
            </div>
            {selectedDayEvents.length === 0 && selectedDayMeetings.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No scheduled events or transcripts on this date.
              </p>
            ) : (
              <div className="space-y-3">
                {selectedDayEvents.map((ev) => (
                  <div
                    key={ev.uid}
                    className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3"
                  >
                    <div className="text-xs font-semibold text-white">
                      {ev.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-indigo-200">
                      {new Date(ev.startTime).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <button
                      onClick={() => onStartRecording(ev.title, 'both')}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
                    >
                      <Radio className="h-3 w-3" />
                      <span>Start Transcribing</span>
                    </button>
                  </div>
                ))}

                {selectedDayMeetings.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => onSelectMeeting(m.id)}
                    className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-left hover:bg-emerald-500/20 transition"
                  >
                    <div className="text-xs font-semibold text-white">
                      {m.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-emerald-200">
                      {new Date(m.startedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • {formatTime(m.durationSec)}
                    </div>
                    <div className="mt-1.5 text-[11px] font-medium text-emerald-300">
                      Open Transcript & Notes →
                    </div>
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : viewMode === 'week' ? (
        /* WEEK VIEW */
        <div className="flex-1 overflow-auto">
          <div className="min-w-[820px]">
            {/* Clickable Day Column Headers */}
            <div className="sticky top-0 z-10 grid grid-cols-[64px_repeat(7,1fr)] border-b border-zinc-800 bg-zinc-900/95 backdrop-blur">
              <div className="p-2" />
              {weekDays.map((day) => {
                const isToday = isSameDay(day, today);
                const isSelected = isSameDay(day, selectedDate);
                return (
                  <button
                    key={day.toISOString()}
                    onClick={() => jumpToDate(day, true)}
                    className={`border-l border-zinc-800/80 px-2 py-2.5 text-center transition hover:bg-zinc-800/60 ${
                      isSelected ? 'bg-indigo-500/10' : ''
                    }`}
                    title={`Open ${day.toDateString()}`}
                  >
                    <div className="text-[11px] font-medium uppercase text-zinc-400">
                      {day.toLocaleDateString([], { weekday: 'short' })}
                    </div>
                    <div
                      className={`mx-auto mt-1 flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${
                        isToday
                          ? 'bg-indigo-600 text-white'
                          : isSelected
                            ? 'border border-indigo-400 text-indigo-300'
                            : 'text-zinc-200'
                      }`}
                    >
                      {day.getDate()}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Hourly Grid */}
            <div className="relative grid grid-cols-[64px_repeat(7,1fr)]">
              <div>
                {HOURS.map((h) => (
                  <div
                    key={h}
                    className="h-16 border-b border-zinc-900 pr-2 pt-1 text-right text-[11px] text-zinc-500"
                  >
                    {h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}
                  </div>
                ))}
              </div>

              {weekDays.map((day) => {
                const dayEvents = events.filter((ev) =>
                  isSameDay(new Date(ev.startTime), day)
                );
                const dayMeetings = meetings.filter((m) =>
                  isSameDay(new Date(m.startedAt), day)
                );

                return (
                  <div
                    key={day.toISOString()}
                    className={`relative border-l border-zinc-800/60 ${
                      isSameDay(day, selectedDate) ? 'bg-indigo-500/[0.03]' : ''
                    }`}
                  >
                    {HOURS.map((h) => (
                      <div
                        key={h}
                        className="h-16 border-b border-zinc-900/80"
                      />
                    ))}

                    {isSameDay(day, today) && nowTopPx !== null && (
                      <div
                        style={{ top: `${nowTopPx}px` }}
                        className="pointer-events-none absolute left-0 right-0 z-0 flex items-center opacity-75"
                      >
                        <span className="h-2 w-2 -ml-1 rounded-full bg-rose-500" />
                        <div className="h-[1.5px] flex-1 bg-rose-500" />
                      </div>
                    )}

                    {groupDayClusters(dayEvents, dayMeetings).map((cluster) => {
                      const first = cluster.items[0];
                      const extraCount = cluster.items.length - 1;
                      const isEvent = first.kind === 'event';
                      const title = isEvent
                        ? first.event!.title
                        : first.meeting!.title;
                      const timeStr = new Date(
                        isEvent ? first.event!.startTime : first.meeting!.startedAt
                      ).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                      return (
                        <button
                          key={cluster.id}
                          onClick={() => {
                            if (extraCount > 0) {
                              setActiveClusterKey({
                                dayIso: day.toISOString(),
                                clusterId: cluster.id,
                              });
                            } else if (isEvent && first.event) {
                              setSelectedEvent(first.event);
                            } else if (first.meeting) {
                              onSelectMeeting(first.meeting.id);
                            }
                          }}
                          style={{
                            top: `${cluster.topPx}px`,
                            height: `${cluster.heightPx}px`,
                          }}
                          className={`absolute left-1 right-1 z-10 overflow-hidden rounded-lg border px-2 py-1 text-left shadow transition ${
                            isEvent
                              ? 'border-indigo-400/50 bg-zinc-900/95 ring-1 ring-indigo-500/20 hover:bg-indigo-950/90'
                              : 'border-emerald-400/50 bg-zinc-900/95 ring-1 ring-emerald-500/20 hover:bg-emerald-950/90'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div
                              className={`flex min-w-0 items-center gap-1 text-[11px] font-semibold ${
                                isEvent ? 'text-indigo-200' : 'text-emerald-200'
                              }`}
                            >
                              {isEvent ? (
                                first.event?.meetingUrl && (
                                  <Video className="h-3 w-3 shrink-0 text-indigo-400" />
                                )
                              ) : (
                                <FileText className="h-3 w-3 shrink-0 text-emerald-400" />
                              )}
                              <span className="truncate">{title}</span>
                            </div>
                            {extraCount > 0 && (
                              <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 ring-1 ring-amber-500/40">
                                +{extraCount}
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-[10px] ${
                              isEvent ? 'text-indigo-300/80' : 'text-emerald-300/80'
                            }`}
                          >
                            {timeStr}
                            {!isEvent && first.meeting
                              ? ` • ${formatTime(first.meeting.durationSec)}`
                              : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* AGENDA VIEW */
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-4xl space-y-6">
            <div>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                Scheduled Meetings ({events.length})
              </h2>
              {events.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-800 p-5 text-xs text-zinc-500">
                  No Google Calendar events found in the +/-14 day window.
                </p>
              ) : (
                <div className="space-y-2">
                  {events.map((ev) => (
                    <div
                      key={ev.uid}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4"
                    >
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {ev.title}
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-400">
                          {new Date(ev.startTime).toLocaleString([], {
                            weekday: 'short',
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <button
                        onClick={() => onStartRecording(ev.title, 'both')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        <span>Start Transcribing</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Recorded Transcripts ({meetings.length})
              </h2>
              {meetings.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-800 p-5 text-xs text-zinc-500">
                  No recorded transcripts yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {meetings.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => onSelectMeeting(m.id)}
                      className="flex w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-left hover:border-emerald-500/40 transition"
                    >
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {m.title}
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-400">
                          {new Date(m.startedAt).toLocaleString()} •{' '}
                          {formatTime(m.durationSec)}
                        </div>
                      </div>
                      <span className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300">
                        Open Notes
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Overlapping Meetings Cluster Popup Card */}
      {activeCluster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-bold text-white">
                {activeCluster.items.length} Meetings in This Slot
              </div>
              <button
                onClick={() => setActiveClusterKey(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
              {activeCluster.items.map((item) => {
                if (item.kind === 'event' && item.event) {
                  const ev = item.event;
                  const plat = detectPlatformFromText(
                    `${ev.meetingUrl || ''} ${ev.title}`
                  );
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <span className="truncate">{ev.title}</span>
                          {plat && (
                            <span className="shrink-0 rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] text-indigo-200">
                              {plat}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-indigo-200/80">
                          {new Date(ev.startTime).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setActiveClusterKey(null);
                          onStartRecording(ev.title, 'both');
                        }}
                        className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-500"
                      >
                        Transcribe
                      </button>
                    </div>
                  );
                }

                if (item.kind === 'meeting' && item.meeting) {
                  const m = item.meeting;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveClusterKey(null);
                        onSelectMeeting(m.id);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-left hover:bg-emerald-500/20 transition"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white">
                          {m.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-emerald-200/80">
                          {new Date(m.startedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          • {formatTime(m.durationSec)}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                        Open Notes →
                      </span>
                    </button>
                  );
                }

                return null;
              })}
            </div>
          </div>
        </div>
      )}
      {reportModalBot && (
        <SendReportModal
          title={reportModalBot.title}
          endpointUrl={`${API_URL}/api/bot/sessions/${reportModalBot.id}/send-report`}
          pdfUrl={`${API_URL}/api/bot/sessions/${reportModalBot.id}/report.pdf`}
          initialAttendees={reportModalBot.attendees}
          onClose={() => setReportModalBot(null)}
          onSent={() => void loadBotSessions()}
        />
      )}
    </div>
  );
}
