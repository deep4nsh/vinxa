'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Mail,
  Plus,
  Send,
  Sparkles,
  X,
  AlertCircle,
} from 'lucide-react';
import type { BotAttendee } from '@vinxa/shared';
import { authHeaders, getApiUrl } from '@/lib/api';

interface SendReportModalProps {
  title: string;
  endpointUrl: string;
  pdfUrl: string;
  initialAttendees: BotAttendee[];
  onClose: () => void;
  onSent?: () => void;
}

export function SendReportModal({
  title,
  endpointUrl,
  pdfUrl,
  initialAttendees,
  onClose,
  onSent,
}: SendReportModalProps) {
  const [recipients, setRecipients] = useState<string[]>(() =>
    Array.from(
      new Set(
        initialAttendees
          .map((a) => a.email?.trim().toLowerCase())
          .filter((e): e is string => Boolean(e && e.includes('@')))
      )
    )
  );
  const [newEmail, setNewEmail] = useState('');
  const [includePdf, setIncludePdf] = useState(true);
  const [includeTranscript, setIncludeTranscript] = useState(true);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{
    sent: boolean;
    pdfAttached?: boolean;
    sentTo?: string[];
    failedTo?: Array<{ email: string; error: string }>;
    note?: string;
    html?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleAddEmail = () => {
    const clean = newEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) return;
    if (!recipients.includes(clean)) {
      setRecipients((prev) => [...prev, clean]);
    }
    setNewEmail('');
  };

  const handleRemoveEmail = (email: string) => {
    setRecipients((prev) => prev.filter((r) => r !== email));
  };

  const handleDownloadPdf = async () => {
    setError(null);
    try {
      const target = pdfUrl.startsWith('http') ? pdfUrl : `${getApiUrl()}${pdfUrl}`;
      const res = await fetch(target, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        setError(text || `PDF download failed (${res.status})`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'meeting'}-report.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF download failed');
    }
  };

  const handleSend = async () => {
    setSending(true);
    setError(null);
    try {
      const target = endpointUrl.startsWith('http')
        ? endpointUrl
        : `${getApiUrl()}${endpointUrl}`;
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          recipients: recipients.length > 0 ? recipients : undefined,
          includePdf,
          includeTranscript,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Failed to send report');
        return;
      }
      setResult(data);
      onSent?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send report');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-indigo-500/10">
        {/* Gradient Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800 bg-gradient-to-r from-indigo-600/20 via-purple-600/10 to-emerald-600/20 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-500 text-white shadow-lg shadow-indigo-500/25">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                <Sparkles className="h-3 w-3" />
                <span>Resend Member Delivery</span>
              </div>
              <h2 className="text-base font-bold text-white">{title}</h2>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Recipients */}
          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Recipients ({recipients.length} members + Host &amp; Super Admins)
            </label>
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              {recipients.length === 0 ? (
                <span className="text-xs text-zinc-500">
                  No member emails added yet (Super Admins will still receive this report).
                </span>
              ) : (
                recipients.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200"
                  >
                    <span>{email}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveEmail(email)}
                      className="text-indigo-300 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))
              )}
            </div>

            <div className="mt-2.5 flex gap-2">
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddEmail();
                  }
                }}
                placeholder="Add member email (e.g. teammate@company.com)"
                className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddEmail}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Options + PDF Download */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 hover:border-zinc-700">
              <div className="flex items-center gap-2.5">
                <FileText className="h-4 w-4 text-emerald-400" />
                <div>
                  <div className="text-xs font-semibold text-white">Attach PDF Report</div>
                  <div className="text-[11px] text-zinc-400">Formatted A4 executive PDF</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={includePdf}
                onChange={(e) => setIncludePdf(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-emerald-500"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 hover:border-zinc-700">
              <div className="flex items-center gap-2.5">
                <Mail className="h-4 w-4 text-indigo-400" />
                <div>
                  <div className="text-xs font-semibold text-white">Include Full Transcript</div>
                  <div className="text-[11px] text-zinc-400">Speaker-attributed lines</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={includeTranscript}
                onChange={(e) => setIncludeTranscript(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-indigo-500"
              />
            </label>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                {result.sent ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      Delivered via Resend
                      {result.pdfAttached ? ' (with PDF attached)' : ''}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-300">
                    <AlertCircle className="h-4 w-4" />
                    <span>{result.note || 'Email delivery completed with warnings'}</span>
                  </span>
                )}
              </div>

              {result.sentTo && result.sentTo.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {result.sentTo.map((e) => (
                    <span
                      key={e}
                      className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] text-emerald-300"
                    >
                      Sent: {e}
                    </span>
                  ))}
                </div>
              )}

              {result.failedTo && result.failedTo.length > 0 && (
                <div className="space-y-1 text-[11px] text-rose-300">
                  {result.failedTo.map((f) => (
                    <div key={f.email}>
                      Failed for {f.email}: {f.error.slice(0, 140)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 bg-zinc-900/50 px-6 py-4">
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download PDF</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
            >
              Close
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={handleSend}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-emerald-600 px-5 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-600/20 hover:from-indigo-500 hover:to-emerald-500 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{sending ? 'Generating PDF & Sending…' : 'Send PDF & Transcript'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
