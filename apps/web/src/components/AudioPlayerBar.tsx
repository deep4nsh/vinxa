'use client';

import { useEffect, useRef } from 'react';
import { Volume2 } from 'lucide-react';
import { API_URL } from '@/lib/api';

interface AudioPlayerBarProps {
  audioUrl: string | null;
  seekRequest: { time: number; seq: number } | null;
}

export function AudioPlayerBar({ audioUrl, seekRequest }: AudioPlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!seekRequest || !audioRef.current) return;
    const audio = audioRef.current;
    audio.currentTime = Math.max(0, seekRequest.time);
    audio.play().catch(() => {});
  }, [seekRequest]);

  if (!audioUrl) return null;

  const fullUrl = audioUrl.startsWith('http') ? audioUrl : `${API_URL}${audioUrl}`;

  return (
    <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/90 px-4 py-2.5 backdrop-blur">
      <Volume2 className="h-4 w-4 shrink-0 text-indigo-400" />
      <span className="text-xs font-medium text-zinc-400 shrink-0">
        Call Recording
      </span>
      <audio
        ref={audioRef}
        src={fullUrl}
        controls
        className="h-8 w-full accent-indigo-500"
      />
    </div>
  );
}
