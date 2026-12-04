'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bookmark,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  HelpCircle,
  ListChecks,
  LogOut,
  Mail,
  MessageSquare,
  Mic,
  Monitor,
  PictureInPicture2,
  Plus,
  QrCode,
  Radio,
  Search,
  Share2,
  Sparkles,
  Square,
  Trash2,
  X,
  Shield,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type {
  AudioSourceMode,
  Meeting,
  MeetingDetail,
  QAResponse,
  TranscriptSegment,
} from '@vinxa/shared';
import { API_URL, api, getApiUrl } from '@/lib/api';
import { formatTime, getSpeakerBadgeClass } from '@/lib/format';
import {
  detectPlatformFromText,
  LiveInsight,
  useAudioRecorder,
} from '@/hooks/useAudioRecorder';
import { usePictureInPicture } from '@/hooks/usePictureInPicture';
import { AudioPlayerBar } from '@/components/AudioPlayerBar';
import { CalendarView } from '@/components/CalendarView';
import { SuperAdminPortal } from '@/components/SuperAdminPortal';
import { DriftItem, NotesView } from '@/components/NotesView';

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'auto', label: 'Auto-Detect' },
];

export function MeetingWorkspace() {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingDetail | null>(null);
  const [activeTab, setActiveTab] = useState<'studio' | 'qa' | 'calendar' | 'admin'>('studio');

  // Calendar sync state
  const [icsUrl, setIcsUrl] = useState('');
  const [reminderEmail, setReminderEmail] = useState('');
  const [leadMinutes, setLeadMinutes] = useState(2);
  const [calendarEvents, setCalendarEvents] = useState<
    Array<{
      uid: string;
      title: string;
      startTime: string;
      endTime: string | null;
      meetingUrl: string | null;
      description: string | null;
    }>
  >([]);
  const [calendarMsg, setCalendarMsg] = useState<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<{
    id: string;
    email: string;
    name: string;
    avatarUrl: string | null;
  } | null>(null);

  // Instant record setup state
  const [titleInput, setTitleInput] = useState('');
  const [agendaInput, setAgendaInput] = useState('');
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>('both');
  const [language, setLanguage] = useState('en');
  const [showOptions, setShowOptions] = useState(false);

  // Live recording state
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);
  const [liveSegments, setLiveSegments] = useState<TranscriptSegment[]>([]);
  const [interimSegments, setInterimSegments] = useState<Record<string, TranscriptSegment>>({});
  const [liveInsights, setLiveInsights] = useState<LiveInsight[]>([]);
  const [popupInsight, setPopupInsight] = useState<LiveInsight | null>(null);
  const [bookmarkToast, setBookmarkToast] = useState<string | null>(null);
  const [driftItems, setDriftItems] = useState<DriftItem[]>([]);
  const [nextUpcomingEvent, setNextUpcomingEvent] = useState<{
    title: string;
    startTime: string;
    endTime: string | null;
    isOngoing: boolean;
    platform: string | null;
  } | null>(null);
  const [autoTitleSource, setAutoTitleSource] = useState<string | null>(null);
  const [autoStartPrompt, setAutoStartPrompt] = useState<{
    uid: string;
    title: string;
    meetingUrl: string | null;
    countdown: number;
  } | null>(null);
  const triggeredAutoUidsRef = useRef<Set<string>>(new Set());
  const autoStartBusyRef = useRef(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [isProcessingStop, setIsProcessingStop] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);

  // Audio playback seek
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);

  // Share modal
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Past Meeting Q&A
  const [qaInput, setQaInput] = useState('');
  const [qaResult, setQaResult] = useState<QAResponse | null>(null);
  const [qaLoading, setQaLoading] = useState(false);

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const recorder = useAudioRecorder();

  const loadMeetings = useCallback(async (q?: string) => {
    try {
      const list = await api.listMeetings(q);
      setMeetings(list);
    } catch {
      // Backend may not be up yet
    }
  }, []);

  const refreshCalendar = useCallback(async () => {
    try {
      const r = await api.getCalendarEvents();
      setCalendarEvents(r.events);
      setCalendarError(r.error || null);
      const nowMs = Date.now();
      const activeOrNext = r.events.find((ev) => {
        const startMs = new Date(ev.startTime).getTime();
        const endMs = ev.endTime
          ? new Date(ev.endTime).getTime()
          : startMs + 60 * 60 * 1000;
        return endMs >= nowMs && startMs <= nowMs + 30 * 60 * 1000;
      });
      const nextEv =
        activeOrNext ||
        r.events.find(
          (ev) => new Date(ev.startTime).getTime() >= nowMs - 15 * 60 * 1000
        );
      if (nextEv) {
        const platform = detectPlatformFromText(
          `${nextEv.meetingUrl || ''} ${nextEv.title} ${nextEv.description || ''}`
        );
        setNextUpcomingEvent({
          title: nextEv.title,
          startTime: nextEv.startTime,
          endTime: nextEv.endTime,
          isOngoing: new Date(nextEv.startTime).getTime() <= nowMs,
          platform,
        });
        if (activeOrNext) {
          setTitleInput((prev) => {
            if (prev.trim()) return prev;
            setAutoTitleSource(
              platform ? `Calendar • ${platform}` : 'Calendar'
            );
            return activeOrNext.title;
          });
          if (activeOrNext.description) {
            setAgendaInput((prev) =>
              prev.trim() ? prev : activeOrNext.description || ''
            );
          }
        }
      } else {
        setNextUpcomingEvent(null);
      }
    } catch (err) {
      setCalendarError(
        err instanceof Error ? err.message : 'Failed to load calendar'
      );
    }
  }, []);

  useEffect(() => {
    loadMeetings();
    api
      .getAuthMe()
      .then((res) => {
        setAuthUser(res.user);
        if (res.user) refreshCalendar();
      })
      .catch(() => {});

    api
      .getCalendarSettings()
      .then((s) => {
        setIcsUrl(s.icsUrl);
        setReminderEmail(s.reminderEmail);
        setLeadMinutes(s.leadMinutes);
        if (s.icsUrl) refreshCalendar();
      })
      .catch(() => {});

    // Pre-fill from email / notification launch link (?title=...&source=both)
    const params = new URLSearchParams(window.location.search);
    const qTitle = params.get('title');
    const qSource = params.get('source');
    const authError = params.get('authError');
    if (qTitle) setTitleInput(qTitle);
    if (qSource === 'microphone' || qSource === 'tab' || qSource === 'both') {
      setSourceMode(qSource);
    }
    if (authError === 'google_not_configured') {
      setUiError(
        'Google Sign-In needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env (guest mode still works!).'
      );
    }
  }, [loadMeetings, refreshCalendar]);

  // Real-time background sync: refresh meetings every 10s, calendar every 30s, and update active/next event every 15s
  useEffect(() => {
    const meetingsTimer = setInterval(() => {
      loadMeetings(searchQuery);
    }, 10_000);

    const calendarTimer = setInterval(() => {
      if (authUser || icsUrl) {
        refreshCalendar();
      }
    }, activeTab === 'calendar' ? 10_000 : 30_000);

    const clockTimer = setInterval(() => {
      const nowMs = Date.now();
      const activeOrNext = calendarEvents.find((ev) => {
        const startMs = new Date(ev.startTime).getTime();
        const endMs = ev.endTime
          ? new Date(ev.endTime).getTime()
          : startMs + 60 * 60 * 1000;
        return endMs >= nowMs && startMs <= nowMs + 30 * 60 * 1000;
      });
      const nextEv =
        activeOrNext ||
        calendarEvents.find(
          (ev) => new Date(ev.startTime).getTime() >= nowMs - 15 * 60 * 1000
        );
      if (nextEv) {
        const platform = detectPlatformFromText(
          `${nextEv.meetingUrl || ''} ${nextEv.title} ${nextEv.description || ''}`
        );
        setNextUpcomingEvent({
          title: nextEv.title,
          startTime: nextEv.startTime,
          endTime: nextEv.endTime,
          isOngoing: new Date(nextEv.startTime).getTime() <= nowMs,
          platform,
        });
      } else {
        setNextUpcomingEvent(null);
      }
    }, 15_000);

    return () => {
      clearInterval(meetingsTimer);
      clearInterval(calendarTimer);
      clearInterval(clockTimer);
    };
  }, [activeTab, authUser, calendarEvents, icsUrl, loadMeetings, refreshCalendar, searchQuery]);

  useEffect(() => {
    if (!recorder.isRecording) return;
    const interval = setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [recorder.isRecording]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [liveSegments, interimSegments]);

  const handleSelectMeeting = async (id: string) => {
    if (recorder.isRecording) return;
    setActiveTab('studio');
    setUiError(null);
    setDriftItems([]);
    const detail = await api.getMeeting(id);
    setSelectedMeeting(detail);
    api
      .getDecisionDrift(id)
      .then((r) => setDriftItems(r.items))
      .catch(() => {});
  };

  const handleStartRecording = async (overrideTitle?: string, overrideSource?: AudioSourceMode) => {
    setUiError(null);
    setSelectedMeeting(null);
    setLiveSegments([]);
    setInterimSegments({});
    setLiveInsights([]);
    setElapsedSec(0);
    setLastLatencyMs(null);
    setActiveTab('studio');

    const chosenSource = overrideSource || sourceMode;
    if (overrideSource) setSourceMode(overrideSource);
    if (overrideTitle) setTitleInput(overrideTitle);

    const autoTitle =
      (overrideTitle ?? titleInput).trim() ||
      `Call – ${new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })}`;

    let createdId: string | null = null;
    try {
      const created = await api.createMeeting({
        title: autoTitle,
        agenda: agendaInput.trim() || null,
        language,
        audioSource: chosenSource,
      });
      createdId = created.id;
      setActiveMeetingId(created.id);

      await recorder.start({
        meetingId: created.id,
        source: chosenSource,
        language,
        onTranscript: (seg) => {
          if (seg.latencyMs) setLastLatencyMs(Math.round(seg.latencyMs));
          if (seg.isFinal) {
            setInterimSegments((prev) => {
              const next = { ...prev };
              delete next[`${seg.sourceType}_${seg.speakerId}`];
              return next;
            });
            setLiveSegments((prev) => [...prev, seg]);
          } else {
            setInterimSegments((prev) => ({
              ...prev,
              [`${seg.sourceType}_${seg.speakerId}`]: seg,
            }));
          }
        },
        onLiveInsight: (insight) => {
          setLiveInsights((prev) => [insight, ...prev]);
          setPopupInsight(insight);
          setTimeout(() => {
            setPopupInsight((curr) => (curr?.id === insight.id ? null : curr));
          }, 4500);
        },
        onTabDetected: ({ tabTitle }) => {
          if (tabTitle && !(overrideTitle ?? titleInput).trim()) {
            setTitleInput(tabTitle);
            api.updateMeeting(created.id, { title: tabTitle }).catch(() => {});
          }
        },
        onTrackEnded: () => {
          handleStopRecording(created.id);
        },
      });

      await loadMeetings(searchQuery);
    } catch (err) {
      if (createdId) {
        await api.deleteMeeting(createdId).catch(() => {});
      }
      setUiError(
        err instanceof Error ? err.message : 'Unable to start recording'
      );
      setActiveMeetingId(null);
      throw err;
    }
  };

  const handleStopRecording = async (overrideId?: string) => {
    const id = overrideId || activeMeetingId;
    if (!id || isProcessingStop) return;
    setIsProcessingStop(true);
    setUiError(null);

    try {
      const audioBlob = await recorder.stop();
      if (audioBlob && audioBlob.size > 0) {
        await api.uploadAudio(id, audioBlob).catch(() => {});
      }
      const detail = await api.stopMeeting(id, elapsedSec);
      setSelectedMeeting(detail);
      setActiveMeetingId(null);
      setTitleInput('');
      setAgendaInput('');
      await loadMeetings(searchQuery);
    } catch (err) {
      setUiError(
        err instanceof Error ? err.message : 'Error stopping recording'
      );
    } finally {
      setIsProcessingStop(false);
    }
  };

  const handleAddHighlight = useCallback(async () => {
    if (!activeMeetingId) return;
    const lastSeg = liveSegments[liveSegments.length - 1];
    const hl = await api.addHighlight(activeMeetingId, {
      title: `Key Moment at ${formatTime(elapsedSec)}`,
      timestamp: elapsedSec,
      segmentId: lastSeg?.id ?? null,
    });
    setBookmarkToast(`Bookmarked at ${formatTime(hl.timestamp)}`);
    setTimeout(() => setBookmarkToast(null), 2500);
  }, [activeMeetingId, elapsedSec, liveSegments]);

  const pip = usePictureInPicture({
    isRecording: recorder.isRecording,
    elapsedSec,
    lastLatencyMs,
    liveInsights,
    latestSegment:
      liveSegments.length > 0 ? liveSegments[liveSegments.length - 1] : null,
    onHighlight: handleAddHighlight,
    onStop: () => handleStopRecording(),
  });

  useEffect(() => {
    if (!recorder.isRecording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === 'h' &&
        !['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        handleAddHighlight();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [recorder.isRecording, handleAddHighlight]);

  // Scheduled meeting auto-start detector (checks every 15s)
  useEffect(() => {
    if (recorder.isRecording || calendarEvents.length === 0) return;

    const checkSchedule = () => {
      const nowMs = Date.now();
      const due = calendarEvents.find((ev) => {
        if (triggeredAutoUidsRef.current.has(ev.uid)) return false;
        const startMs = new Date(ev.startTime).getTime();
        return nowMs >= startMs - 60_000 && nowMs <= startMs + 5 * 60_000;
      });
      if (!due) return;

      triggeredAutoUidsRef.current.add(due.uid);
      setAutoStartPrompt({
        uid: due.uid,
        title: due.title,
        meetingUrl: due.meetingUrl,
        countdown: 5,
      });

      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        const n = new Notification(`Meeting Starting: ${due.title}`, {
          body: 'Click to open Vinxa and start transcribing.',
        });
        n.onclick = () => {
          window.focus();
        };
      }
    };

    checkSchedule();
    const timer = setInterval(checkSchedule, 15_000);
    return () => clearInterval(timer);
  }, [calendarEvents, recorder.isRecording]);

  // 5-second countdown -> attempt automatic Mic + Tab start
  useEffect(() => {
    if (!autoStartPrompt) return;
    if (autoStartPrompt.countdown <= 0) {
      if (autoStartBusyRef.current) return;
      autoStartBusyRef.current = true;
      const target = autoStartPrompt;
      setAutoStartPrompt(null);
      handleStartRecording(target.title, 'both')
        .catch(() => {
          setTitleInput(target.title);
          setSourceMode('both');
          setUiError(
            `Ready to record "${target.title}" (Mic + Tab). Click Start Recording Now to select your meeting tab.`
          );
        })
        .finally(() => {
          autoStartBusyRef.current = false;
        });
      return;
    }
    const t = setTimeout(() => {
      setAutoStartPrompt((prev) =>
        prev ? { ...prev, countdown: prev.countdown - 1 } : null
      );
    }, 1000);
    return () => clearTimeout(t);
  }, [autoStartPrompt]);

  const handleShare = async () => {
    if (!selectedMeeting) return;
    const { shareToken } = await api.shareMeeting(selectedMeeting.id);
    const url = `${window.location.origin}/shared/${shareToken}`;
    setShareUrl(url);
    setSelectedMeeting({ ...selectedMeeting, shareToken });
  };

  const handleRevokeShare = async () => {
    if (!selectedMeeting) return;
    await api.revokeShare(selectedMeeting.id);
    setShareUrl(null);
    setSelectedMeeting({ ...selectedMeeting, shareToken: null });
  };

  const handleAskQA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaInput.trim() || qaLoading) return;
    setQaLoading(true);
    try {
      const res = await api.askQA(qaInput.trim());
      setQaResult(res);
    } catch (err) {
      setUiError(err instanceof Error ? err.message : 'Q&A request failed');
    } finally {
      setQaLoading(false);
    }
  };

  const handleSeek = (seconds: number) => {
    setSeekRequest((prev) => ({ time: seconds, seq: (prev?.seq || 0) + 1 }));
  };

  const interimList = useMemo(
    () => Object.values(interimSegments),
    [interimSegments]
  );

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100">
      {/* Sidebar */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-900/40">
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white shadow-lg shadow-indigo-600/30">
              V
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">
                VINXA
              </div>
              <div className="text-[11px] text-zinc-400">
                Meeting Intelligence
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2 p-3">
          <button
            disabled={recorder.isRecording}
            onClick={() => {
              setSelectedMeeting(null);
              setActiveTab('studio');
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 hover:bg-indigo-500 disabled:opacity-50 transition"
          >
            <Plus className="h-4 w-4" />
            <span>New Recording</span>
          </button>

          <button
            disabled={recorder.isRecording}
            onClick={() => setActiveTab('qa')}
            className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              activeTab === 'qa'
                ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-300'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Ask Past Meetings (Q&A)</span>
          </button>

          <button
            disabled={recorder.isRecording}
            onClick={() => setActiveTab('calendar')}
            className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              activeTab === 'calendar'
                ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-300'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>Calendar & Reminders</span>
          </button>

          <button
            disabled={recorder.isRecording}
            onClick={() => setActiveTab('admin')}
            className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              activeTab === 'admin'
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            <span>Super Admin Portal</span>
          </button>

          <div className="relative pt-1">
            <Search className="absolute left-2.5 top-3.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                loadMeetings(e.target.value);
              }}
              placeholder="Search meetings..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950/70 py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <div className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Recent Calls ({meetings.length})
          </div>
          {meetings.length === 0 ? (
            <p className="px-2 py-4 text-xs text-zinc-500">
              No recordings yet. Hit Record to start your first call.
            </p>
          ) : (
            <div className="space-y-1.5">
              {meetings.map((m) => (
                <div
                  key={m.id}
                  onClick={() => handleSelectMeeting(m.id)}
                  className={`group flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 transition ${
                    selectedMeeting?.id === m.id
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-transparent hover:border-zinc-800 hover:bg-zinc-900/70'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-zinc-200">
                      {m.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
                      {m.id === activeMeetingId && recorder.isRecording ? (
                        <span className="inline-flex items-center gap-1 font-mono text-rose-400">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" />
                          {formatTime(elapsedSec)}
                        </span>
                      ) : (
                        <span>{formatTime(m.durationSec)}</span>
                      )}
                      <span>•</span>
                      <span className="capitalize">{m.status}</span>
                    </div>
                  </div>
                  {!recorder.isRecording && (
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.deleteMeeting(m.id);
                        if (selectedMeeting?.id === m.id) {
                          setSelectedMeeting(null);
                        }
                        loadMeetings(searchQuery);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-rose-400 transition"
                      title="Delete meeting"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Google Sign-In / Profile Footer */}
        <div className="border-t border-zinc-800/80 p-3">
          {authUser ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {authUser.avatarUrl ? (
                  <img
                    src={authUser.avatarUrl}
                    alt={authUser.name}
                    className="h-7 w-7 rounded-full"
                  />
                ) : (
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">
                    {authUser.name[0]}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-white">
                    {authUser.name}
                  </div>
                  <div className="truncate text-[10px] text-zinc-400">
                    {authUser.email}
                  </div>
                </div>
              </div>
              <button
                onClick={async () => {
                  await api.logout();
                  setAuthUser(null);
                }}
                title="Sign out"
                className="p-1 text-zinc-400 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                window.location.href = `${getApiUrl()}/api/auth/google`;
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 hover:bg-zinc-800 transition"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>Sign in with Google</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex flex-1 flex-col overflow-hidden">
        {uiError && (
          <div className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-6 py-2.5 text-xs text-rose-200">
            <span>{uiError}</span>
            <button onClick={() => setUiError(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {activeTab === 'admin' ? (
          <SuperAdminPortal onOpenMeeting={(id) => handleSelectMeeting(id)} />
        ) : activeTab === 'calendar' ? (
          <CalendarView
            googleConnected={Boolean(authUser)}
            events={calendarEvents}
            meetings={meetings}
            icsUrl={icsUrl}
            reminderEmail={reminderEmail}
            leadMinutes={leadMinutes}
            calendarError={calendarError}
            onRefresh={refreshCalendar}
            onSaveSettings={async (s) => {
              await api.saveCalendarSettings(s);
              setIcsUrl(s.icsUrl);
              setReminderEmail(s.reminderEmail);
              setLeadMinutes(s.leadMinutes);
              await refreshCalendar();
            }}
            onStartRecording={(title, src) => handleStartRecording(title, src)}
            onSelectMeeting={(id) => handleSelectMeeting(id)}
            onSendReminderEmail={async (ev) => {
              if (!reminderEmail) return;
              const launchUrl = `${window.location.origin}/?title=${encodeURIComponent(
                ev.title
              )}&source=both`;
              const r = await api.sendCalendarNotify({
                to: reminderEmail,
                eventTitle: ev.title,
                startTime: ev.startTime,
                launchUrl,
                meetingUrl: ev.meetingUrl,
              });
              setCalendarMsg(
                r.sent
                  ? `Reminder sent to ${reminderEmail}`
                  : r.note || 'Email preview ready'
              );
            }}
          />
        ) : activeTab === 'qa' ? (
          <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col overflow-y-auto p-8">
            <div className="mb-6">
              <h1 className="text-2xl font-bold text-white">
                Ask Past Meetings
              </h1>
              <p className="mt-1 text-sm text-zinc-400">
                Query decisions, owners, and discussions across all your recorded
                calls with verified citations.
              </p>
            </div>

            <form onSubmit={handleAskQA} className="flex gap-3">
              <input
                value={qaInput}
                onChange={(e) => setQaInput(e.target.value)}
                placeholder='e.g. "What did we decide on pricing?" or "Who owns the launch?"'
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={qaLoading}
                className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {qaLoading ? 'Searching...' : 'Ask Vinxa'}
              </button>
            </form>

            {qaResult && (
              <div className="mt-6 space-y-5">
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-400">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Answer</span>
                  </div>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-200">
                    {qaResult.answer}
                  </p>
                </div>

                {qaResult.citations.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      Source Citations
                    </div>
                    {qaResult.citations.map((c) => (
                      <button
                        key={c.segmentId}
                        onClick={() => handleSelectMeeting(c.meetingId)}
                        className="flex w-full items-start justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5 text-left hover:border-indigo-500/40 transition"
                      >
                        <div>
                          <div className="text-xs font-semibold text-indigo-300">
                            {c.meetingTitle} • {c.speakerName}
                          </div>
                          <p className="mt-1 text-sm text-zinc-300">{c.text}</p>
                        </div>
                        <span className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400">
                          {formatTime(c.timestamp)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : recorder.isRecording ? (
          /* LIVE RECORDING STUDIO */
          <div className="flex flex-1 flex-col overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-zinc-900/50 px-6 py-4">
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500 opacity-75" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-rose-500" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-white">
                    {titleInput.trim() || 'Live Call Recording'}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <span className="font-mono text-zinc-200">
                      {formatTime(elapsedSec)}
                    </span>
                    <span>•</span>
                    <span className="capitalize">
                      {recorder.detectedPlatform || sourceMode}
                    </span>
                    {recorder.sttMode && (
                      <>
                        <span>•</span>
                        <span className="text-indigo-300">
                          STT: {recorder.sttMode}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Waveform & Latency */}
              <div className="flex items-center gap-3">
                <div className="flex h-7 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3">
                  {[0.3, 0.6, 1, 0.7, 0.4].map((mult, idx) => (
                    <div
                      key={idx}
                      className="w-1 rounded-full bg-indigo-400 transition-all duration-75"
                      style={{
                        height: `${Math.max(
                          4,
                          Math.min(20, recorder.audioLevel * 22 * mult)
                        )}px`,
                      }}
                    />
                  ))}
                </div>

                {lastLatencyMs !== null && (
                  <span
                    className={`rounded-full border px-2.5 py-1 font-mono text-xs ${
                      lastLatencyMs < 2000
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {lastLatencyMs}ms lag
                  </span>
                )}

                {pip.isSupported && (
                  <button
                    onClick={() => (pip.isPipOpen ? pip.closePip() : pip.openPip())}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      pip.isPipOpen
                        ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                        : 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    }`}
                    title="Float live highlights on top of Meet / Zoom / Teams"
                  >
                    <PictureInPicture2 className="h-3.5 w-3.5" />
                    <span>{pip.isPipOpen ? 'PiP Active' : 'Pop Out PiP'}</span>
                  </button>
                )}

                <button
                  onClick={handleAddHighlight}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 transition"
                  title="Shortcut: press H"
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  <span>{bookmarkToast || 'Highlight (H)'}</span>
                </button>

                <button
                  disabled={isProcessingStop}
                  onClick={() => handleStopRecording()}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>
                    {isProcessingStop ? 'Generating Notes...' : 'Stop & Summarize'}
                  </span>
                </button>
              </div>
            </header>

            {/* Live Transcript Stream + Live Intelligence Sidebar */}
            <div className="flex flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-6">
                <div className="mx-auto max-w-3xl space-y-3">
                  {liveSegments.length === 0 && interimList.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-zinc-800 p-10 text-center">
                      <Radio className="mx-auto h-8 w-8 text-indigo-400 animate-pulse" />
                      <p className="mt-3 text-sm font-medium text-zinc-300">
                        Listening for speech...
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">
                        Words will stream here in real time with speaker labels
                        and timestamps.
                      </p>
                    </div>
                  )}

                  {liveSegments.map((seg) => (
                    <div
                      key={seg.id}
                      className="flex items-start gap-3 rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3.5"
                    >
                      <span className="mt-0.5 shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400">
                        {formatTime(seg.startTime)}
                      </span>
                      <div className="flex-1">
                        <span
                          className={`mr-2 inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${getSpeakerBadgeClass(
                            seg.speakerId
                          )}`}
                        >
                          {seg.speakerName}
                        </span>
                        <span className="text-sm text-zinc-100">{seg.text}</span>
                      </div>
                    </div>
                  ))}

                  {interimList.map((seg) => (
                    <div
                      key={seg.id}
                      className="flex items-start gap-3 rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-3.5"
                    >
                      <span className="mt-0.5 shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400">
                        {formatTime(seg.startTime)}
                      </span>
                      <div className="flex-1">
                        <span
                          className={`mr-2 inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${getSpeakerBadgeClass(
                            seg.speakerId
                          )}`}
                        >
                          {seg.speakerName}
                        </span>
                        <span className="text-sm italic text-zinc-400">
                          {seg.text}...
                        </span>
                      </div>
                    </div>
                  ))}
                  <div ref={transcriptEndRef} />
                </div>
              </div>

              {/* Live Intelligence Sidebar */}
              <aside className="hidden w-80 shrink-0 flex-col border-l border-zinc-800 bg-zinc-900/40 p-4 lg:flex">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Live Intelligence</span>
                </div>
                {liveInsights.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    Decisions, action items, and open questions will appear here
                    automatically as the conversation unfolds.
                  </p>
                ) : (
                  <div className="space-y-2.5 overflow-y-auto">
                    {liveInsights.map((ins) => (
                      <div
                        key={ins.id}
                        className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-xs"
                      >
                        <div className="mb-1 flex items-center justify-between">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold uppercase ${
                              ins.kind === 'decision'
                                ? 'text-emerald-400'
                                : ins.kind === 'action'
                                  ? 'text-indigo-400'
                                  : 'text-amber-400'
                            }`}
                          >
                            {ins.kind === 'decision' ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : ins.kind === 'action' ? (
                              <ListChecks className="h-3 w-3" />
                            ) : (
                              <HelpCircle className="h-3 w-3" />
                            )}
                            <span>{ins.kind}</span>
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            {formatTime(ins.timestamp)}
                          </span>
                        </div>
                        <p className="text-zinc-200">{ins.text}</p>
                        {ins.ownerMissing && (
                          <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            <span>Owner missing</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </aside>
            </div>

            {/* Quick 2-Speaker Stage Rehearsal Bar when in browser/mock mode */}
            {(recorder.sttMode === 'mock' || recorder.sttMode === 'browser-speech') && (
              <div className="border-t border-zinc-800 bg-zinc-900/60 px-6 py-2.5">
                <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-500">
                    Stage Demo Helper (inject 2-speaker test lines):
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() =>
                        recorder.sendSimulatedLine(
                          'speaker_0',
                          'We decided to launch the new pricing tier on Monday.'
                        )
                      }
                      className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-zinc-200 hover:bg-zinc-700"
                    >
                      + Speaker 1 (Decision)
                    </button>
                    <button
                      onClick={() =>
                        recorder.sendSimulatedLine(
                          'speaker_1',
                          'I will prepare the customer announcement by Friday.'
                        )
                      }
                      className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-zinc-200 hover:bg-zinc-700"
                    >
                      + Speaker 2 (Action)
                    </button>
                    <button
                      onClick={() =>
                        recorder.sendSimulatedLine(
                          'speaker_1',
                          'Who will update the billing webhook before release?'
                        )
                      }
                      className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-zinc-200 hover:bg-zinc-700"
                    >
                      + Speaker 2 (Open Question)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : selectedMeeting ? (
          /* POST-MEETING NOTES & AUDIO EVIDENCE VIEW */
          <div className="flex flex-1 flex-col overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-zinc-900/40 px-6 py-4">
              <div>
                <h1 className="text-lg font-bold text-white">
                  {selectedMeeting.title}
                </h1>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-zinc-400">
                  <span>
                    {new Date(selectedMeeting.startedAt).toLocaleString()}
                  </span>
                  <span>•</span>
                  <span>{formatTime(selectedMeeting.durationSec)}</span>
                  <span>•</span>
                  <span className="capitalize">{selectedMeeting.audioSource}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleShare}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>Share Read-Only Link</span>
                </button>
              </div>
            </header>

            <div className="flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-5xl space-y-6">
                <AudioPlayerBar
                  audioUrl={selectedMeeting.audioUrl}
                  seekRequest={seekRequest}
                />

                <NotesView
                  meeting={selectedMeeting}
                  driftItems={driftItems}
                  onOpenMeeting={(id) => handleSelectMeeting(id)}
                  onSeekAudio={handleSeek}
                  onRenameSpeaker={async (speakerId, displayName) => {
                    await api.renameSpeaker(
                      selectedMeeting.id,
                      speakerId,
                      displayName
                    );
                    const refreshed = await api.getMeeting(selectedMeeting.id);
                    setSelectedMeeting(refreshed);
                  }}
                  onUpdateAction={async (actionId, patch) => {
                    const { notes } = await api.updateActionItem(
                      selectedMeeting.id,
                      actionId,
                      patch
                    );
                    setSelectedMeeting({ ...selectedMeeting, notes });
                  }}
                  onSendWebhook={async (webhookUrl) => {
                    await api.sendWebhook(selectedMeeting.id, webhookUrl);
                  }}
                  onRegenerateNotes={async () => {
                    const refreshed = await api.regenerateNotes(
                      selectedMeeting.id
                    );
                    setSelectedMeeting(refreshed);
                  }}
                />
              </div>
            </div>
          </div>
        ) : (
          /* ZERO-FRICTION 1-CLICK INSTANT RECORD LANDING */
          <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-8">
            <div className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900/50 p-8 shadow-2xl">
              <div className="mb-6 text-center">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>No Install • Chrome & Edge</span>
                </span>
                <h1 className="mt-4 text-3xl font-bold tracking-tight text-white">
                  Record any call. Get verifiable notes.
                </h1>
                <p className="mt-2 text-sm text-zinc-400">
                  Stream live transcription in under 2 seconds, then share clean
                  decisions and action items the moment the call ends.
                </p>
              </div>

              {/* Audio Source Selector */}
              <div className="mb-5 grid grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      id: 'microphone',
                      label: 'Microphone',
                      icon: Mic,
                      hint: 'In-room / stage',
                    },
                    {
                      id: 'tab',
                      label: 'Browser Tab',
                      icon: Monitor,
                      hint: 'Meet / Zoom / Teams',
                    },
                    {
                      id: 'both',
                      label: 'Mic + Tab',
                      icon: Radio,
                      hint: 'Full call capture',
                    },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = sourceMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSourceMode(opt.id)}
                      className={`flex flex-col items-center rounded-xl border p-3.5 text-center transition ${
                        active
                          ? 'border-indigo-500 bg-indigo-500/15 text-white'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      <Icon className="mb-1.5 h-5 w-5" />
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span className="mt-0.5 text-[10px] opacity-75">
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(sourceMode === 'tab' || sourceMode === 'both') && (
                <div className="mb-4 rounded-xl border border-indigo-500/20 bg-indigo-500/5 px-3.5 py-2.5 text-xs text-indigo-200">
                  When Chrome/Edge prompts you, choose the{' '}
                  <strong>Browser Tab</strong> of your call and toggle{' '}
                  <strong>&ldquo;Share tab audio&rdquo;</strong>.
                </div>
              )}

              {/* Optional Title / Language toggle */}
              <div className="mb-5 space-y-3">
                {autoTitleSource && (
                  <div className="flex items-center justify-between text-[11px] text-indigo-300">
                    <span>Auto-filled from {autoTitleSource}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setTitleInput('');
                        setAutoTitleSource(null);
                      }}
                      className="text-zinc-400 hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                )}
                <input
                  value={titleInput}
                  onChange={(e) => {
                    setTitleInput(e.target.value);
                    setAutoTitleSource(null);
                  }}
                  placeholder="Meeting title (auto-fetched from calendar or time)"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
                />

                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <button
                    type="button"
                    onClick={() => setShowOptions((v) => !v)}
                    className="hover:text-zinc-200"
                  >
                    {showOptions ? '− Hide agenda' : '+ Add agenda (optional)'}
                  </button>

                  <div className="flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5" />
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-200 outline-none"
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {showOptions && (
                  <textarea
                    value={agendaInput}
                    onChange={(e) => setAgendaInput(e.target.value)}
                    rows={2}
                    placeholder="Agenda or key context for AI summary..."
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
                  />
                )}
              </div>

              <button
                onClick={() => handleStartRecording().catch(() => {})}
                className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-indigo-600 px-6 py-3.5 text-sm font-semibold text-white shadow-xl shadow-indigo-600/25 hover:bg-indigo-500 transition"
              >
                <Radio className="h-4 w-4" />
                <span>Start Recording Now</span>
              </button>

              {nextUpcomingEvent && (
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    {nextUpcomingEvent.isOngoing ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                        Happening now:{' '}
                      </span>
                    ) : (
                      <span className="text-zinc-400">Next on calendar: </span>
                    )}
                    <span className="font-semibold text-white">
                      {nextUpcomingEvent.title}
                    </span>
                    <span className="ml-1.5 text-indigo-300">
                      {new Date(nextUpcomingEvent.startTime).toLocaleTimeString(
                        [],
                        {
                          hour: '2-digit',
                          minute: '2-digit',
                        }
                      )}
                    </span>
                  </div>
                  <button
                    onClick={() =>
                      handleStartRecording(nextUpcomingEvent.title, 'both')
                    }
                    className="shrink-0 rounded-lg bg-indigo-500/20 px-2.5 py-1 font-semibold text-indigo-300 hover:bg-indigo-500/30"
                  >
                    Record This
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Scheduled Meeting Auto-Start Banner */}
      {autoStartPrompt && !recorder.isRecording && (
        <div className="fixed left-1/2 top-5 z-50 w-full max-w-md -translate-x-1/2 rounded-2xl border border-indigo-500/50 bg-zinc-900/95 p-4 shadow-2xl backdrop-blur">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                Meeting Starting Now • Mic + Tab in {autoStartPrompt.countdown}s
              </div>
              <div className="mt-1 text-sm font-semibold text-white">
                {autoStartPrompt.title}
              </div>
            </div>
            <button
              onClick={() => setAutoStartPrompt(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => {
                const t = autoStartPrompt.title;
                setAutoStartPrompt(null);
                handleStartRecording(t, 'both');
              }}
              className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Start Mic + Tab Now
            </button>
            <button
              onClick={() => {
                const t = autoStartPrompt.title;
                setAutoStartPrompt(null);
                handleStartRecording(t, 'microphone');
              }}
              className="rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-700"
            >
              Start Mic Only
            </button>
            <button
              onClick={() => setAutoStartPrompt(null)}
              className="rounded-xl px-3 py-2 text-xs text-zinc-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Smart Highlight Floating Popup Toast */}
      {popupInsight && (
        <div className="fixed bottom-5 right-5 z-50 w-80 rounded-2xl border border-indigo-500/40 bg-zinc-900/95 p-4 shadow-2xl backdrop-blur">
          <div className="mb-1 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Smart {popupInsight.kind} Caught</span>
            </span>
            <button
              onClick={() => setPopupInsight(null)}
              className="text-zinc-500 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-xs leading-relaxed text-zinc-100">
            {popupInsight.text}
          </p>
        </div>
      )}

      {/* Share Modal with QR Code */}
      {shareUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-base font-bold text-white">
                <QrCode className="h-5 w-5 text-indigo-400" />
                <span>Share Read-Only Notes</span>
              </div>
              <button
                onClick={() => setShareUrl(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-col items-center rounded-xl bg-white p-4">
              <QRCodeSVG
                id="vinxa-share-qr"
                value={shareUrl}
                size={192}
                level="M"
                includeMargin
              />
              <button
                type="button"
                onClick={() => {
                  const svg = document.getElementById('vinxa-share-qr');
                  if (!svg) return;
                  const xml = new XMLSerializer().serializeToString(svg);
                  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'vinxa-meeting-qr.svg';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-zinc-100 px-2.5 py-1 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-200"
              >
                <Download className="h-3 w-3" />
                <span>Download QR</span>
              </button>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <input
                readOnly
                value={shareUrl}
                className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none"
              />
              <button
                onClick={() => {
                  navigator.clipboard.writeText(shareUrl);
                  setCopiedShare(true);
                  setTimeout(() => setCopiedShare(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                {copiedShare ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-zinc-800 pt-3 text-xs">
              <a
                href={shareUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-indigo-400 hover:underline"
              >
                Open shared page ↗
              </a>
              <button
                onClick={handleRevokeShare}
                className="text-rose-400 hover:text-rose-300"
              >
                Revoke link
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
