'use client';

import { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { Pause, Play, Volume2 } from 'lucide-react';
import { API_URL } from '@/lib/api';
import { formatTime } from '@/lib/format';

interface AudioPlayerBarProps {
  audioUrl: string | null;
  seekRequest: { time: number; seq: number } | null;
}

const SPEEDS = [1, 1.5, 2] as const;

export function AudioPlayerBar({ audioUrl, seekRequest }: AudioPlayerBarProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const fullUrl = audioUrl
    ? audioUrl.startsWith('http')
      ? audioUrl
      : `${API_URL}${audioUrl}`
    : null;

  useEffect(() => {
    if (!fullUrl || !containerRef.current) return;

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: '#3f3f46',
      progressColor: '#6366f1',
      cursorColor: '#a5b4fc',
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      height: 36,
      url: fullUrl,
    });

    wsRef.current = ws;

    ws.on('ready', () => {
      setDuration(ws.getDuration());
    });
    ws.on('timeupdate', (t) => {
      setCurrentTime(t);
    });
    ws.on('play', () => setIsPlaying(true));
    ws.on('pause', () => setIsPlaying(false));
    ws.on('finish', () => setIsPlaying(false));

    return () => {
      ws.destroy();
      wsRef.current = null;
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
    };
  }, [fullUrl]);

  useEffect(() => {
    if (!seekRequest || !wsRef.current) return;
    const ws = wsRef.current;
    const dur = ws.getDuration();
    if (dur > 0) {
      ws.seekTo(Math.min(1, Math.max(0, seekRequest.time / dur)));
      ws.play().catch(() => {});
    }
  }, [seekRequest]);

  if (!fullUrl) return null;

  const togglePlay = () => {
    wsRef.current?.playPause();
  };

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    wsRef.current?.setPlaybackRate(SPEEDS[nextIdx]);
  };

  return (
    <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/90 px-4 py-2.5 backdrop-blur print:hidden">
      <button
        onClick={togglePlay}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white hover:bg-indigo-500 transition"
        title={isPlaying ? 'Pause' : 'Play'}
      >
        {isPlaying ? (
          <Pause className="h-3.5 w-3.5 fill-current" />
        ) : (
          <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
        )}
      </button>

      <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 shrink-0">
        <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
        <span>{formatTime(currentTime)}</span>
        <span>/</span>
        <span>{formatTime(duration)}</span>
      </div>

      <div ref={containerRef} className="min-w-0 flex-1 cursor-pointer" />

      <button
        onClick={cycleSpeed}
        className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 font-mono text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700"
        title="Playback speed"
      >
        {SPEEDS[speedIdx]}x
      </button>
    </div>
  );
}
