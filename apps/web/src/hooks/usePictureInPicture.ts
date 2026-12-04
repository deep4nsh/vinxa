'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TranscriptSegment } from '@vinxa/shared';
import type { LiveInsight } from '@/hooks/useAudioRecorder';
import { formatTime } from '@/lib/format';

interface PiPState {
  isRecording: boolean;
  elapsedSec: number;
  lastLatencyMs: number | null;
  liveInsights: LiveInsight[];
  latestSegment: TranscriptSegment | null;
  onHighlight: () => void;
  onStop: () => void;
}

export function usePictureInPicture(state: PiPState) {
  const [isPipOpen, setIsPipOpen] = useState(false);
  const pipWindowRef = useRef<Window | null>(null);
  const callbacksRef = useRef({ onHighlight: state.onHighlight, onStop: state.onStop });
  callbacksRef.current = { onHighlight: state.onHighlight, onStop: state.onStop };

  const isSupported =
    typeof window !== 'undefined' && 'documentPictureInPicture' in window;

  const closePip = useCallback(() => {
    if (pipWindowRef.current) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
    }
    setIsPipOpen(false);
  }, []);

  const renderPipDom = useCallback(
    (win: Window) => {
      const doc = win.document;
      const timerEl = doc.getElementById('vinxa-pip-timer');
      const lagEl = doc.getElementById('vinxa-pip-lag');
      const liveLineEl = doc.getElementById('vinxa-pip-line');
      const listEl = doc.getElementById('vinxa-pip-insights');

      if (timerEl) timerEl.textContent = formatTime(state.elapsedSec);
      if (lagEl) {
        lagEl.textContent =
          state.lastLatencyMs !== null ? `${state.lastLatencyMs}ms` : 'live';
      }
      if (liveLineEl) {
        liveLineEl.textContent = state.latestSegment
          ? `${state.latestSegment.speakerName}: ${state.latestSegment.text}`
          : 'Listening for speech...';
      }
      if (listEl) {
        if (state.liveInsights.length === 0) {
          listEl.innerHTML =
            '<div class="empty">Smart highlights (decisions, actions, questions) will pop up here automatically.</div>';
        } else {
          listEl.innerHTML = state.liveInsights
            .slice(0, 6)
            .map((ins) => {
              const badgeColor =
                ins.kind === 'decision'
                  ? '#10b981'
                  : ins.kind === 'action'
                    ? '#818cf8'
                    : '#f59e0b';
              const escaped = ins.text
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
              return `<div class="card">
                <div class="card-top">
                  <span class="kind" style="color:${badgeColor}">${ins.kind.toUpperCase()}</span>
                  <span class="ts">${formatTime(ins.timestamp)}</span>
                </div>
                <div class="text">${escaped}</div>
                ${
                  ins.ownerMissing
                    ? '<div class="warn">⚠ Owner missing</div>'
                    : ''
                }
              </div>`;
            })
            .join('');
        }
      }
    },
    [
      state.elapsedSec,
      state.lastLatencyMs,
      state.latestSegment,
      state.liveInsights,
    ]
  );

  const openPip = useCallback(async () => {
    if (!isSupported) return;
    if (pipWindowRef.current) {
      pipWindowRef.current.focus();
      return;
    }

    const dpip = (
      window as unknown as {
        documentPictureInPicture: {
          requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;

    const pipWin = await dpip.requestWindow({ width: 380, height: 480 });
    pipWindowRef.current = pipWin;
    setIsPipOpen(true);

    pipWin.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>Vinxa Live Highlights</title>
          <style>
            * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
            body { background: #09090b; color: #f4f4f5; display: flex; flex-direction: column; height: 100vh; padding: 12px; gap: 10px; }
            .header { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #27272a; padding-bottom: 8px; }
            .title { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; }
            .dot { width: 8px; height: 8px; border-radius: 999px; background: #f43f5e; }
            .meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #a1a1aa; font-family: monospace; }
            .lag { background: rgba(16,185,129,0.12); color: #6ee7b7; padding: 2px 6px; border-radius: 999px; }
            .live-line { background: #18181b; border: 1px solid #27272a; border-radius: 8px; padding: 8px 10px; font-size: 12px; color: #d4d4d8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .insights { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
            .empty { color: #71717a; font-size: 12px; text-align: center; margin-top: 28px; line-height: 1.5; }
            .card { background: #18181b; border: 1px solid #27272a; border-radius: 10px; padding: 10px; }
            .card-top { display: flex; justify-content: space-between; margin-bottom: 4px; }
            .kind { font-size: 10px; font-weight: 700; letter-spacing: 0.05em; }
            .ts { font-size: 10px; color: #71717a; font-family: monospace; }
            .text { font-size: 12px; color: #f4f4f5; line-height: 1.4; }
            .warn { margin-top: 5px; font-size: 10px; color: #fbbf24; }
            .actions { display: flex; gap: 8px; border-top: 1px solid #27272a; padding-top: 8px; }
            button { flex: 1; border: none; border-radius: 8px; padding: 8px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
            .btn-hl { background: rgba(245,158,11,0.15); color: #fcd34d; border: 1px solid rgba(245,158,11,0.35); }
            .btn-stop { background: #e11d48; color: #fff; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="title"><span class="dot"></span><span>VINXA LIVE</span></div>
            <div class="meta"><span id="vinxa-pip-timer">00:00</span><span id="vinxa-pip-lag" class="lag">live</span></div>
          </div>
          <div id="vinxa-pip-line" class="live-line">Listening for speech...</div>
          <div id="vinxa-pip-insights" class="insights"></div>
          <div class="actions">
            <button id="vinxa-pip-hl" class="btn-hl">+ Highlight</button>
            <button id="vinxa-pip-stop" class="btn-stop">Stop & Summarize</button>
          </div>
        </body>
      </html>
    `);
    pipWin.document.close();

    pipWin.document
      .getElementById('vinxa-pip-hl')
      ?.addEventListener('click', () => callbacksRef.current.onHighlight());
    pipWin.document
      .getElementById('vinxa-pip-stop')
      ?.addEventListener('click', () => {
        callbacksRef.current.onStop();
        closePip();
      });

    pipWin.addEventListener('pagehide', () => {
      pipWindowRef.current = null;
      setIsPipOpen(false);
    });

    renderPipDom(pipWin);
  }, [closePip, isSupported, renderPipDom]);

  useEffect(() => {
    if (pipWindowRef.current) {
      renderPipDom(pipWindowRef.current);
    }
  }, [renderPipDom]);

  useEffect(() => {
    if (!state.isRecording && pipWindowRef.current) {
      closePip();
    }
  }, [state.isRecording, closePip]);

  return { isSupported, isPipOpen, openPip, closePip };
}
