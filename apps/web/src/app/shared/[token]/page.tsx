'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Download, Lock } from 'lucide-react';
import type { MeetingDetail } from '@vinxa/shared';
import { api, getApiUrl } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { AudioPlayerBar } from '@/components/AudioPlayerBar';
import { NotesView } from '@/components/NotesView';

function SharedNotesContent() {
  const params = useParams<{ token: string }>();
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);

  useEffect(() => {
    if (!params?.token) return;
    api
      .getSharedMeeting(params.token)
      .then(setMeeting)
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Shared link not found')
      );
  }, [params?.token]);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 p-6 text-center text-zinc-200">
        <h1 className="text-xl font-bold text-white">Link Unavailable</h1>
        <p className="mt-2 text-sm text-zinc-400">{error}</p>
        <Link
          href="/"
          className="mt-6 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          Open Vinxa
        </Link>
      </div>
    );
  }

  if (!meeting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Loading shared meeting notes...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-900/50 px-6 py-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white">
              V
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">{meeting.title}</h1>
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span>{new Date(meeting.startedAt).toLocaleString()}</span>
                <span>•</span>
                <span>{formatTime(meeting.durationSec)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={async () => {
                setDownloadingPdf(true);
                setPdfError(null);
                try {
                  const res = await fetch(
                    `${getApiUrl()}/api/shared/${encodeURIComponent(params.token)}/report.pdf`
                  );
                  if (!res.ok) {
                    const txt = await res.text().catch(() => res.statusText);
                    setPdfError(txt || `PDF download failed (${res.status})`);
                    return;
                  }
                  const blob = await res.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${
                    meeting.title
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-|-$/g, '') || 'meeting'
                  }-report.pdf`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (err) {
                  setPdfError(
                    err instanceof Error ? err.message : 'PDF download failed'
                  );
                } finally {
                  setDownloadingPdf(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{downloadingPdf ? 'Generating PDF…' : 'Download PDF'}</span>
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-300">
              <Lock className="h-3 w-3" />
              <span>Read-Only Shared Notes</span>
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 p-6">
        {pdfError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {pdfError}
          </div>
        )}
        <AudioPlayerBar audioUrl={meeting.audioUrl} seekRequest={seekRequest} />
        <NotesView
          meeting={meeting}
          readOnly
          onSeekAudio={(sec) =>
            setSeekRequest((prev) => ({ time: sec, seq: (prev?.seq || 0) + 1 }))
          }
        />
      </main>
    </div>
  );
}

export default function SharedNotesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
          Loading shared meeting notes...
        </div>
      }
    >
      <SharedNotesContent />
    </Suspense>
  );
}
