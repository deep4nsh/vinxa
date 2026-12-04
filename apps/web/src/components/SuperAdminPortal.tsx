'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  FileText,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AdminMeetingEntry,
  BotSession,
  MeetingDetail,
  SuperAdmin,
} from '@vinxa/shared';
import { API_URL, authHeaders, getApiUrl } from '@/lib/api';
import { SendReportModal } from '@/components/SendReportModal';

interface SuperAdminPortalProps {
  onOpenMeeting: (meetingId: string) => void;
}

function formatSec(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SuperAdminPortal({ onOpenMeeting }: SuperAdminPortalProps) {
  const [superAdmins, setSuperAdmins] = useState<SuperAdmin[]>([]);
  const [meetings, setMeetings] = useState<AdminMeetingEntry[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<{
    meeting: MeetingDetail;
    botSession: BotSession | null;
  } | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [autoEmailAll, setAutoEmailAll] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);

  const loadPortalData = async () => {
    try {
      const [saRes, mRes] = await Promise.all([
        fetch(`${API_URL}/api/admin/super-admins`, { credentials: 'include', headers: authHeaders() }),
        fetch(`${API_URL}/api/admin/meetings`, { credentials: 'include', headers: authHeaders() }),
      ]);
      if (saRes.status === 401 || saRes.status === 403) {
        const err = await saRes.json().catch(() => ({}));
        setAuthError(err.error || 'Super Admin authentication required.');
        return;
      }
      setAuthError(null);
      if (saRes.ok) setSuperAdmins(await saRes.json());
      if (mRes.ok) setMeetings(await mRes.json());
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    void loadPortalData();
  }, []);

  const handleAddSuperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`${API_URL}/api/admin/super-admins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          email: emailInput.trim(),
          name: nameInput.trim() || undefined,
          autoEmailAll,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data?.error?.formErrors?.[0] || 'Failed to add super admin');
        return;
      }
      setEmailInput('');
      setNameInput('');
      setStatusMsg(`Added Super Admin: ${data.email}`);
      await loadPortalData();
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveSuperAdmin = async (id: string) => {
    setBusy(true);
    try {
      await fetch(`${API_URL}/api/admin/super-admins/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
        credentials: 'include',
      });
      await loadPortalData();
    } finally {
      setBusy(false);
    }
  };

  const handleInspectMeeting = async (meetingId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/meetings/${meetingId}`, {
        headers: authHeaders(),
        credentials: 'include',
      });
      if (res.ok) {
        setSelectedDetail(await res.json());
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendReport = async (meetingId: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`${API_URL}/api/admin/meetings/${meetingId}/send-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.sent) {
        setStatusMsg(
          `Sent transcript & report to: ${data.recipients.join(', ')}`
        );
      } else {
        setStatusMsg(data.note || 'Report preview ready.');
      }
    } finally {
      setBusy(false);
    }
  };

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return meetings;
    return meetings.filter(({ meeting, botSession }) => {
      const hay = [
        meeting.title,
        botSession?.hostEmail || '',
        ...(botSession?.attendees.map((a) => a.email) || []),
        ...(botSession?.participants.map((p) => p.name) || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [meetings, searchQuery]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 px-6 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white">Super Admin Portal</h1>
            <p className="text-xs text-zinc-400">
              Manage Super Admins and access transcripts for every meeting—even uninvited or unattended ones.
            </p>
          </div>
        </div>
        <button
          onClick={loadPortalData}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {authError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-500/10 px-6 py-3 text-xs text-rose-200">
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => {
              window.location.href = `${getApiUrl()}/api/auth/google`;
            }}
            className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-zinc-200"
          >
            Sign in with Google
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-6 py-2 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
        {/* Left column: Super Admin Management + All Meetings List */}
        <div className="flex flex-col overflow-y-auto border-b border-zinc-800/80 p-5 lg:col-span-5 lg:border-b-0 lg:border-r">
          {/* Add Super Admin Form */}
          <div className="mb-5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
              <Shield className="h-3.5 w-3.5" />
              <span>Add Super Admin</span>
            </h2>
            <form onSubmit={handleAddSuperAdmin} className="space-y-2.5">
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="superadmin@company.com"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Name (optional)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={autoEmailAll}
                  onChange={(e) => setAutoEmailAll(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-950 text-amber-500"
                />
                <span>Auto-email all meeting transcripts &amp; reports</span>
              </label>
              <button
                type="submit"
                disabled={busy || !emailInput.trim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Super Admin</span>
              </button>
            </form>

            {superAdmins.length > 0 && (
              <div className="mt-4 space-y-1.5 border-t border-zinc-800 pt-3">
                {superAdmins.map((sa) => (
                  <div
                    key={sa.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-white">
                        {sa.name ? `${sa.name} (${sa.email})` : sa.email}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {sa.autoEmailAll
                          ? 'Receives all meeting transcripts'
                          : 'Portal access only'}
                      </div>
                    </div>
                    <button
                      onClick={() => handleRemoveSuperAdmin(sa.id)}
                      title="Remove Super Admin"
                      className="p-1 text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Global Meetings Feed */}
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              All Meetings ({filteredMeetings.length})
            </h2>
          </div>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by title, participant, or email..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-2 pl-8 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            {filteredMeetings.map(({ meeting, segmentCount, botSession }) => {
              const isSelected = selectedDetail?.meeting.id === meeting.id;
              return (
                <button
                  key={meeting.id}
                  onClick={() => handleInspectMeeting(meeting.id)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? 'border-amber-500/60 bg-amber-500/10'
                      : 'border-zinc-800 bg-zinc-900/50 hover:bg-zinc-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-white">
                      {meeting.title}
                    </span>
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                      {segmentCount} lines
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                    <span>{new Date(meeting.startedAt).toLocaleString()}</span>
                    {botSession && (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <Bot className="h-3 w-3" />
                        {botSession.status.replace('_', ' ')}
                      </span>
                    )}
                    {botSession && botSession.participants.length > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        {botSession.participants.length}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right column: Full Transcript & Details Inspector */}
        <div className="flex flex-col overflow-y-auto p-6 lg:col-span-7">
          {!selectedDetail ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-zinc-500">
              <Shield className="mb-3 h-10 w-10 text-zinc-700" />
              <div className="text-sm font-medium text-zinc-300">
                Select any meeting to inspect its full transcript &amp; details
              </div>
              <p className="mt-1 max-w-md text-xs text-zinc-500">
                Super Admins can view and mail reports for every meeting recorded in Vinxa, regardless of whether they were invited or joined.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-white">
                    {selectedDetail.meeting.title}
                  </h2>
                  <div className="mt-1 text-xs text-zinc-400">
                    {new Date(selectedDetail.meeting.startedAt).toLocaleString()} •{' '}
                    {selectedDetail.meeting.segments.length} transcript segments
                    {selectedDetail.botSession?.hostEmail &&
                      ` • Host: ${selectedDetail.botSession.hostEmail}`}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => onOpenMeeting(selectedDetail.meeting.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Open in Studio</span>
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => setShowReportModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Send PDF &amp; Transcript</span>
                  </button>
                </div>
              </div>

              {selectedDetail.botSession && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase text-zinc-400">
                      <Users className="h-3.5 w-3.5" />
                      <span>Live Participants</span>
                    </div>
                    <div className="text-xs text-zinc-200">
                      {selectedDetail.botSession.participants.length > 0
                        ? selectedDetail.botSession.participants
                            .map((p) => p.name)
                            .join(', ')
                        : 'None recorded'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase text-zinc-400">
                      <Mail className="h-3.5 w-3.5" />
                      <span>Calendar Members</span>
                    </div>
                    <div className="text-xs text-zinc-200">
                      {selectedDetail.botSession.attendees.length > 0
                        ? selectedDetail.botSession.attendees
                            .map((a) => a.email)
                            .join(', ')
                        : 'No calendar attendees attached'}
                    </div>
                  </div>
                </div>
              )}

              {selectedDetail.meeting.notes?.summary && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                  <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                    Summary
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-200">
                    {selectedDetail.meeting.notes.summary}
                  </p>
                </div>
              )}

              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Full Transcript
                </div>
                <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                  {selectedDetail.meeting.segments.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      No transcript segments recorded yet.
                    </p>
                  ) : (
                    selectedDetail.meeting.segments.map((seg) => (
                      <div key={seg.id} className="text-xs leading-relaxed">
                        <span className="mr-2 font-mono text-[11px] text-zinc-500">
                          [{formatSec(seg.startTime)}]
                        </span>
                        <span className="mr-1.5 font-semibold text-indigo-300">
                          {seg.speakerName}:
                        </span>
                        <span className="text-zinc-200">{seg.text}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {showReportModal && selectedDetail && (
        <SendReportModal
          title={selectedDetail.meeting.title}
          endpointUrl={`${API_URL}/api/admin/meetings/${selectedDetail.meeting.id}/send-report`}
          pdfUrl={`${API_URL}/api/admin/meetings/${selectedDetail.meeting.id}/report.pdf`}
          initialAttendees={selectedDetail.botSession?.attendees || []}
          onClose={() => setShowReportModal(false)}
        />
      )}
    </div>
  );
}
