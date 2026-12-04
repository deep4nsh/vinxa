'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Edit3,
  GitCompareArrows,
  HelpCircle,
  ListChecks,
  Play,
  Printer,
  Send,
  Sparkles,
  Users,
  Volume2,
} from 'lucide-react';
import type { MeetingDetail } from '@vinxa/shared';
import { API_URL } from '@/lib/api';
import { formatTime, getSpeakerBadgeClass } from '@/lib/format';

export interface DriftItem {
  decisionId: string;
  currentText: string;
  previousText: string;
  previousMeetingId: string;
  previousMeetingTitle: string;
  previousMeetingDate: string;
  kind: 'updated' | 'conflict';
}

interface NotesViewProps {
  meeting: MeetingDetail;
  readOnly?: boolean;
  driftItems?: DriftItem[];
  onOpenMeeting?: (meetingId: string) => void;
  onSeekAudio?: (seconds: number) => void;
  onRenameSpeaker?: (speakerId: string, newName: string) => Promise<void>;
  onUpdateAction?: (
    actionId: string,
    patch: { owner?: string | null; deadline?: string | null; completed?: boolean }
  ) => Promise<void>;
  onSendWebhook?: (webhookUrl: string) => Promise<void>;
  onRegenerateNotes?: () => Promise<void>;
}

export function NotesView({
  meeting,
  readOnly = false,
  driftItems = [],
  onOpenMeeting,
  onSeekAudio,
  onRenameSpeaker,
  onUpdateAction,
  onSendWebhook,
  onRegenerateNotes,
}: NotesViewProps) {
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');
  const [editingActionOwner, setEditingActionOwner] = useState<string | null>(null);
  const [ownerDraft, setOwnerDraft] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [showWebhookBox, setShowWebhookBox] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const notes = meeting.notes;

  const handleListenSummary = async () => {
    if (!notes?.summary) return;
    if (isSpeaking) {
      window.speechSynthesis?.cancel();
      setIsSpeaking(false);
      return;
    }
    setIsSpeaking(true);
    try {
      const res = await fetch(`${API_URL}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: notes.summary,
          language: meeting.language === 'auto' ? 'en-IN' : meeting.language,
        }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => {
          URL.revokeObjectURL(url);
          setIsSpeaking(false);
        };
        audio.onerror = () => setIsSpeaking(false);
        await audio.play();
        return;
      }
    } catch {
      // Fallback to browser SpeechSynthesis
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(notes.summary);
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utter);
    } else {
      setIsSpeaking(false);
    }
  };

  const handleCopyMarkdown = () => {
    if (!notes) return;
    const lines = [
      `# ${meeting.title}`,
      `**Summary:** ${notes.summary}`,
      '',
      notes.decisions.length
        ? `## Decisions\n${notes.decisions.map((d) => `- ${d.text}`).join('\n')}`
        : '',
      notes.actionItems.length
        ? `## Action Items\n${notes.actionItems
            .map(
              (a) =>
                `- [${a.completed ? 'x' : ' '}] ${a.task} (${a.owner || 'Owner required'}${
                  a.deadline ? `, due ${a.deadline}` : ''
                })`
            )
            .join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    navigator.clipboard.writeText(lines);
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  const handleSaveSpeaker = async (speakerId: string) => {
    if (!speakerDraft.trim() || !onRenameSpeaker) return;
    await onRenameSpeaker(speakerId, speakerDraft.trim());
    setEditingSpeaker(null);
  };

  const handleSaveOwner = async (actionId: string) => {
    if (!onUpdateAction) return;
    await onUpdateAction(actionId, { owner: ownerDraft.trim() || null });
    setEditingActionOwner(null);
  };

  const handleWebhookSubmit = async () => {
    if (!webhookUrl.trim() || !onSendWebhook) return;
    setWebhookStatus('Sending...');
    try {
      await onSendWebhook(webhookUrl.trim());
      setWebhookStatus('Sent to webhook!');
      setTimeout(() => setWebhookStatus(null), 3000);
    } catch (err) {
      setWebhookStatus(err instanceof Error ? err.message : 'Failed');
    }
  };

  return (
    <div className="space-y-6">
      {/* Speakers bar */}
      {meeting.speakers.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            <Users className="h-3.5 w-3.5" />
            <span>Speakers ({meeting.speakers.length})</span>
            {!readOnly && (
              <span className="font-normal normal-case text-zinc-500">
                — Click a speaker to rename across the transcript
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {meeting.speakers.map((sp) =>
              editingSpeaker === sp.speakerId ? (
                <div key={sp.speakerId} className="flex items-center gap-1.5">
                  <input
                    value={speakerDraft}
                    onChange={(e) => setSpeakerDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveSpeaker(sp.speakerId);
                      if (e.key === 'Escape') setEditingSpeaker(null);
                    }}
                    autoFocus
                    className="rounded-lg border border-indigo-500 bg-zinc-950 px-2.5 py-1 text-xs text-white outline-none"
                    placeholder="Enter name..."
                  />
                  <button
                    onClick={() => handleSaveSpeaker(sp.speakerId)}
                    className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    Save
                  </button>
                </div>
              ) : (
                <button
                  key={sp.speakerId}
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return;
                    setEditingSpeaker(sp.speakerId);
                    setSpeakerDraft(sp.displayName);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${getSpeakerBadgeClass(
                    sp.speakerId
                  )} ${readOnly ? 'cursor-default' : 'hover:opacity-80'}`}
                >
                  <span>{sp.displayName}</span>
                  {!readOnly && <Edit3 className="h-3 w-3 opacity-70" />}
                </button>
              )
            )}
          </div>
        </div>
      )}

      {/* Highlights / Bookmarks */}
      {meeting.highlights.length > 0 && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
            <Bookmark className="h-3.5 w-3.5" />
            <span>Highlighted Moments</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {meeting.highlights.map((hl) => (
              <button
                key={hl.id}
                onClick={() => onSeekAudio?.(hl.timestamp)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 transition"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>{formatTime(hl.timestamp)}</span>
                <span className="text-amber-100/90">{hl.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* AI Notes */}
      {notes ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Executive Summary */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                <span>Executive Summary</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleListenSummary}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition print:hidden"
                >
                  <Volume2 className="h-3 w-3 text-indigo-400" />
                  <span>{isSpeaking ? 'Stop Audio' : 'Listen'}</span>
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition print:hidden"
                >
                  <Printer className="h-3 w-3" />
                  <span>Print / PDF</span>
                </button>
                <button
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition print:hidden"
                >
                  {copiedMd ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span>Copied Markdown</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy Markdown</span>
                    </>
                  )}
                </button>
                {!readOnly && onRegenerateNotes && (
                  <button
                    onClick={onRegenerateNotes}
                    className="text-xs text-zinc-400 hover:text-indigo-300 transition"
                  >
                    Regenerate AI Notes
                  </button>
                )}
              </div>
            </div>
            <p className="text-sm leading-relaxed text-zinc-300">
              {notes.summary}
            </p>
            {notes.discussionPoints.length > 0 && (
              <div className="mt-4 border-t border-zinc-800 pt-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Key Discussion Points
                </div>
                <ul className="space-y-1.5 text-sm text-zinc-300">
                  {notes.discussionPoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Decisions with Evidence Receipts */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <span>Decisions ({notes.decisions.length})</span>
            </div>
            {notes.decisions.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No explicit decisions were detected.
              </p>
            ) : (
              <ul className="space-y-3">
                {notes.decisions.map((d) => {
                  const drift = driftItems.find((x) => x.decisionId === d.id);
                  return (
                    <li
                      key={d.id}
                      className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3"
                    >
                      <p className="text-sm text-zinc-200">{d.text}</p>
                      {d.timestamp !== null && d.timestamp !== undefined && (
                        <button
                          onClick={() => onSeekAudio?.(d.timestamp!)}
                          className="mt-2 inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 transition"
                          title="Jump to audio evidence"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>Evidence {formatTime(d.timestamp)}</span>
                        </button>
                      )}
                      {drift && (
                        <div className="mt-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs">
                          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                            <GitCompareArrows className="h-3.5 w-3.5" />
                            <span>Decision Drift Detected</span>
                          </div>
                          <p className="mt-1 text-amber-100/90">
                            Previously in{' '}
                            <button
                              disabled={!onOpenMeeting}
                              onClick={() => onOpenMeeting?.(drift.previousMeetingId)}
                              className="underline hover:text-white disabled:no-underline"
                            >
                              {drift.previousMeetingTitle}
                            </button>
                            : &ldquo;{drift.previousText}&rdquo;
                          </p>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Action Items with Owner-Missing Detection */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ListChecks className="h-4 w-4 text-indigo-400" />
                <span>Action Items ({notes.actionItems.length})</span>
              </div>
              {!readOnly && onSendWebhook && notes.actionItems.length > 0 && (
                <button
                  onClick={() => setShowWebhookBox((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition"
                >
                  <Send className="h-3 w-3" />
                  <span>Jira / ADO Webhook</span>
                </button>
              )}
            </div>

            {showWebhookBox && (
              <div className="mb-3 flex flex-col gap-2 rounded-lg border border-zinc-700 bg-zinc-950 p-3">
                <div className="flex gap-2">
                  <input
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://your-jira-or-ado-webhook-url..."
                    className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <button
                    onClick={handleWebhookSubmit}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    Send
                  </button>
                </div>
                {webhookStatus && (
                  <span className="text-xs text-indigo-300">{webhookStatus}</span>
                )}
              </div>
            )}

            {notes.actionItems.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No action items were detected.
              </p>
            ) : (
              <ul className="space-y-3">
                {notes.actionItems.map((a) => (
                  <li
                    key={a.id}
                    className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <button
                        disabled={readOnly}
                        onClick={() =>
                          onUpdateAction?.(a.id, { completed: !a.completed })
                        }
                        className="mt-0.5 text-zinc-400 hover:text-indigo-400 disabled:cursor-default"
                      >
                        {a.completed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Circle className="h-4 w-4" />
                        )}
                      </button>
                      <div className="flex-1">
                        <p
                          className={`text-sm ${
                            a.completed
                              ? 'text-zinc-500 line-through'
                              : 'text-zinc-200'
                          }`}
                        >
                          {a.task}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {editingActionOwner === a.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                value={ownerDraft}
                                onChange={(e) => setOwnerDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveOwner(a.id);
                                  if (e.key === 'Escape')
                                    setEditingActionOwner(null);
                                }}
                                autoFocus
                                placeholder="Owner name..."
                                className="rounded border border-indigo-500 bg-zinc-900 px-2 py-0.5 text-xs text-white outline-none"
                              />
                              <button
                                onClick={() => handleSaveOwner(a.id)}
                                className="rounded bg-indigo-600 px-2 py-0.5 text-xs text-white"
                              >
                                Save
                              </button>
                            </div>
                          ) : a.owner ? (
                            <button
                              disabled={readOnly}
                              onClick={() => {
                                if (readOnly) return;
                                setEditingActionOwner(a.id);
                                setOwnerDraft(a.owner || '');
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-indigo-300"
                            >
                              <span>Owner: {a.owner}</span>
                            </button>
                          ) : (
                            <button
                              disabled={readOnly}
                              onClick={() => {
                                if (readOnly) return;
                                setEditingActionOwner(a.id);
                                setOwnerDraft('');
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              <span>Owner required</span>
                            </button>
                          )}

                          {a.deadline && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
                              <Clock className="h-3 w-3" />
                              <span>{a.deadline}</span>
                            </span>
                          )}

                          {a.timestamp !== null && a.timestamp !== undefined && (
                            <button
                              onClick={() => onSeekAudio?.(a.timestamp!)}
                              className="inline-flex items-center gap-1 rounded-md bg-zinc-800/80 px-2 py-0.5 text-xs text-zinc-300 hover:text-white"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              <span>{formatTime(a.timestamp)}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Unresolved Questions */}
          {notes.unresolvedQuestions.length > 0 && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-2">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                <HelpCircle className="h-4 w-4 text-amber-400" />
                <span>
                  Unresolved Questions ({notes.unresolvedQuestions.length})
                </span>
              </div>
              <ul className="space-y-2">
                {notes.unresolvedQuestions.map((q) => (
                  <li
                    key={q.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-sm text-zinc-300"
                  >
                    <span>{q.question}</span>
                    {q.timestamp !== null && q.timestamp !== undefined && (
                      <button
                        onClick={() => onSeekAudio?.(q.timestamp!)}
                        className="inline-flex shrink-0 items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300 hover:text-white"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>{formatTime(q.timestamp)}</span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-sm text-zinc-400">
          {meeting.status === 'processing'
            ? 'Generating structured AI notes...'
            : 'Notes have not been generated yet.'}
        </div>
      )}

      {/* Full Timestamped Transcript */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Full Transcript ({meeting.segments.length} segments)
          </h3>
        </div>
        {meeting.segments.length === 0 ? (
          <p className="text-sm text-zinc-500">No transcript segments recorded.</p>
        ) : (
          <div className="space-y-3">
            {meeting.segments.map((seg) => (
              <div
                key={seg.id}
                className="group flex items-start gap-3 rounded-lg p-2 hover:bg-zinc-800/40 transition"
              >
                <button
                  onClick={() => onSeekAudio?.(seg.startTime)}
                  className="mt-0.5 shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400 group-hover:bg-indigo-600 group-hover:text-white transition"
                >
                  {formatTime(seg.startTime)}
                </button>
                <div className="flex-1">
                  <span
                    className={`mr-2 inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${getSpeakerBadgeClass(
                      seg.speakerId
                    )}`}
                  >
                    {seg.speakerName}
                  </span>
                  <span className="text-sm leading-relaxed text-zinc-200">
                    {seg.text}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
