'use client';

import { useMemo, useState } from 'react';
import {
  Bell,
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
  Settings,
  Video,
  X,
} from 'lucide-react';
import type { AudioSourceMode, Meeting } from '@vinxa/shared';
import { API_URL } from '@/lib/api';
import { formatTime } from '@/lib/format';

export interface CalendarEventItem {
  uid: string;
  title: string;
  startTime: string;
  endTime: string | null;
  meetingUrl: string | null;
  description: string | null;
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
  const [draftIcs, setDraftIcs] = useState(icsUrl);
  const [draftEmail, setDraftEmail] = useState(reminderEmail);
  const [draftLead, setDraftLead] = useState(leadMinutes);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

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

  const today = new Date();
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

          {googleConnected ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              <span>Google Calendar Synced</span>
            </span>
          ) : (
            <a
              href={`${API_URL}/api/auth/google`}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-zinc-200 transition"
            >
              Connect Google Calendar
            </a>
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

      {/* Collapsible Settings Drawer */}
      {showSettings && (
        <div className="border-b border-zinc-800 bg-zinc-900/80 px-6 py-4">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Reminder & Secondary Calendar Settings
              </span>
              <button
                onClick={() => setShowSettings(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Optional .ics Feed URL (Outlook / Apple / Secondary)
                </label>
                <input
                  value={draftIcs}
                  onChange={(e) => setDraftIcs(e.target.value)}
                  placeholder="https://calendar.google.com/.../basic.ics"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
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
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Notify Before Call (min)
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
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={async () => {
                  await onSaveSettings({
                    icsUrl: draftIcs,
                    reminderEmail: draftEmail,
                    leadMinutes: draftLead,
                  });
                  setStatusMsg('Settings saved & calendar synced.');
                  setTimeout(() => setStatusMsg(null), 3000);
                }}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Save Settings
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
                <span>Enable Browser Alerts</span>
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
            <div className="text-sm font-semibold text-white">
              {selectedEvent.title}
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
              <a
                href={selectedEvent.meetingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Join Call</span>
              </a>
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
                    className="pointer-events-none absolute left-0 right-0 z-10 flex items-center"
                  >
                    <span className="h-2 w-2 -ml-1 rounded-full bg-rose-500" />
                    <div className="h-[1.5px] flex-1 bg-rose-500" />
                  </div>
                )}

                {selectedDayEvents.map((ev) => {
                  const start = new Date(ev.startTime);
                  const end = ev.endTime
                    ? new Date(ev.endTime)
                    : new Date(start.getTime() + 45 * 60 * 1000);
                  const startHour = start.getHours() + start.getMinutes() / 60;
                  const durationHrs = Math.max(
                    0.5,
                    (end.getTime() - start.getTime()) / (60 * 60 * 1000)
                  );
                  const topPx = Math.max(0, (startHour - 8) * 64);
                  const heightPx = Math.max(36, durationHrs * 64);

                  return (
                    <button
                      key={ev.uid}
                      onClick={() => setSelectedEvent(ev)}
                      style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                      className="absolute left-3 right-3 overflow-hidden rounded-xl border border-indigo-400/40 bg-indigo-600/25 px-3 py-1.5 text-left hover:bg-indigo-600/40 transition"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-100">
                        {ev.meetingUrl && (
                          <Video className="h-3.5 w-3.5 text-indigo-300" />
                        )}
                        <span>{ev.title}</span>
                      </div>
                      <div className="text-[11px] text-indigo-200/80">
                        {start.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </button>
                  );
                })}

                {selectedDayMeetings.map((m) => {
                  const start = new Date(m.startedAt);
                  const startHour = start.getHours() + start.getMinutes() / 60;
                  const durationHrs = Math.max(0.5, (m.durationSec || 1800) / 3600);
                  const topPx = Math.max(0, (startHour - 8) * 64);
                  const heightPx = Math.max(36, durationHrs * 64);

                  return (
                    <button
                      key={m.id}
                      onClick={() => onSelectMeeting(m.id)}
                      style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                      className="absolute left-3 right-3 overflow-hidden rounded-xl border border-emerald-400/40 bg-emerald-600/25 px-3 py-1.5 text-left hover:bg-emerald-600/40 transition"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-100">
                        <FileText className="h-3.5 w-3.5 text-emerald-300" />
                        <span>{m.title}</span>
                      </div>
                      <div className="text-[11px] text-emerald-200/80">
                        {start.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        • {formatTime(m.durationSec)}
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
                        className="pointer-events-none absolute left-0 right-0 z-10 flex items-center"
                      >
                        <span className="h-2 w-2 -ml-1 rounded-full bg-rose-500" />
                        <div className="h-[1.5px] flex-1 bg-rose-500" />
                      </div>
                    )}

                    {dayEvents.map((ev) => {
                      const start = new Date(ev.startTime);
                      const end = ev.endTime
                        ? new Date(ev.endTime)
                        : new Date(start.getTime() + 45 * 60 * 1000);
                      const startHour =
                        start.getHours() + start.getMinutes() / 60;
                      const durationHrs = Math.max(
                        0.5,
                        (end.getTime() - start.getTime()) / (60 * 60 * 1000)
                      );
                      const topPx = Math.max(0, (startHour - 8) * 64);
                      const heightPx = Math.max(30, durationHrs * 64);

                      return (
                        <button
                          key={ev.uid}
                          onClick={() => setSelectedEvent(ev)}
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          className="absolute left-1 right-1 overflow-hidden rounded-lg border border-indigo-400/40 bg-indigo-600/25 px-2 py-1 text-left hover:bg-indigo-600/40 transition"
                        >
                          <div className="flex items-center gap-1 truncate text-[11px] font-semibold text-indigo-100">
                            {ev.meetingUrl && (
                              <Video className="h-3 w-3 shrink-0 text-indigo-300" />
                            )}
                            <span className="truncate">{ev.title}</span>
                          </div>
                          <div className="text-[10px] text-indigo-200/80">
                            {start.toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </button>
                      );
                    })}

                    {dayMeetings.map((m) => {
                      const start = new Date(m.startedAt);
                      const startHour =
                        start.getHours() + start.getMinutes() / 60;
                      const durationHrs = Math.max(
                        0.5,
                        (m.durationSec || 1800) / 3600
                      );
                      const topPx = Math.max(0, (startHour - 8) * 64);
                      const heightPx = Math.max(32, durationHrs * 64);

                      return (
                        <button
                          key={m.id}
                          onClick={() => onSelectMeeting(m.id)}
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          className="absolute left-1 right-1 overflow-hidden rounded-lg border border-emerald-400/40 bg-emerald-600/25 px-2 py-1 text-left hover:bg-emerald-600/40 transition"
                        >
                          <div className="flex items-center gap-1 truncate text-[11px] font-semibold text-emerald-100">
                            <FileText className="h-3 w-3 shrink-0 text-emerald-300" />
                            <span className="truncate">{m.title}</span>
                          </div>
                          <div className="text-[10px] text-emerald-200/80">
                            {start.toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            • {formatTime(m.durationSec)}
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
    </div>
  );
}
