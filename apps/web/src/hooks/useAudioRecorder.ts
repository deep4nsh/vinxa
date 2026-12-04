'use client';

import { useCallback, useRef, useState } from 'react';
import type { AudioSourceMode, TranscriptSegment } from '@vinxa/shared';
import { WS_URL } from '@/lib/api';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface LiveInsight {
  id: string;
  kind: 'decision' | 'action' | 'question';
  text: string;
  ownerMissing?: boolean;
  timestamp: number;
  segmentId: string;
}

export type DetectedPlatform = 'Google Meet' | 'Zoom' | 'Microsoft Teams' | 'Browser Tab' | 'Microphone';

export function detectPlatformFromText(text?: string | null): DetectedPlatform | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  if (lower.includes('meet.google.com') || /\bmeet\b/.test(lower)) return 'Google Meet';
  if (lower.includes('zoom.us') || /\bzoom\b/.test(lower)) return 'Zoom';
  if (lower.includes('teams.microsoft.com') || /\bmicrosoft teams\b|\bteams\b/.test(lower)) {
    return 'Microsoft Teams';
  }
  return null;
}

export function extractMeetingTitleFromTabLabel(label?: string | null): string | null {
  if (!label) return null;
  let clean = label.trim();
  // Ignore generic browser stream IDs like "tab:123:456" or "window:..."
  if (/^(tab|screen|window):/i.test(clean)) return null;
  clean = clean
    .replace(/^Meet\s*[-–—]\s*/i, '')
    .replace(/\s*[-–—|]\s*(Google Meet|Zoom|Microsoft Teams)$/i, '')
    .trim();
  if (!clean || /^(Google Meet|Zoom|Microsoft Teams)$/i.test(clean)) {
    return null;
  }
  return clean;
}

export function useAudioRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [wsStatus, setWsStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [sttMode, setSttMode] = useState<string>('');
  const [detectedPlatform, setDetectedPlatform] = useState<DetectedPlatform | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const streamsRef = useRef<MediaStream[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const isStoppingRef = useRef(false);
  const startedAtMsRef = useRef<number>(0);

  const cleanupStreams = useCallback(() => {
    for (const s of streamsRef.current) {
      for (const track of s.getTracks()) {
        track.stop();
      }
    }
    streamsRef.current = [];
  }, []);

  const start = useCallback(
    async (opts: {
      meetingId: string;
      source: AudioSourceMode;
      language: string;
      onTranscript: (segment: TranscriptSegment) => void;
      onLiveInsight?: (insight: LiveInsight) => void;
      onTabDetected?: (info: {
        platform: DetectedPlatform;
        tabTitle: string | null;
      }) => void;
      onTrackEnded?: () => void;
    }) => {
      setError(null);
      isStoppingRef.current = false;
      recordedChunksRef.current = [];
      startedAtMsRef.current = Date.now();

      try {
        let micStream: MediaStream | null = null;
        let tabStream: MediaStream | null = null;

        if (opts.source === 'microphone') {
          setDetectedPlatform('Microphone');
        }

        if (opts.source === 'microphone' || opts.source === 'both') {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          streamsRef.current.push(micStream);
        }

        if (opts.source === 'tab' || opts.source === 'both') {
          tabStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true,
          });
          const vLabel = tabStream.getVideoTracks()[0]?.label || '';
          const aLabel = tabStream.getAudioTracks()[0]?.label || '';
          const platform =
            detectPlatformFromText(vLabel) ||
            detectPlatformFromText(aLabel) ||
            'Browser Tab';
          const tabTitle =
            extractMeetingTitleFromTabLabel(vLabel) ||
            extractMeetingTitleFromTabLabel(aLabel);
          setDetectedPlatform(platform);
          opts.onTabDetected?.({ platform, tabTitle });

          // Discard video tracks immediately; we only need audio
          for (const vTrack of tabStream.getVideoTracks()) {
            vTrack.stop();
            tabStream.removeTrack(vTrack);
          }
          if (tabStream.getAudioTracks().length === 0) {
            tabStream.getTracks().forEach((t) => t.stop());
            cleanupStreams();
            throw new Error(
              'No tab audio detected. Please select a Browser Tab and check "Share tab audio".'
            );
          }
          tabStream.getAudioTracks()[0].onended = () => {
            if (!isStoppingRef.current) {
              opts.onTrackEnded?.();
            }
          };
          streamsRef.current.push(tabStream);
        }

        // Open WebSocket to backend gateway
        setWsStatus('connecting');
        const ws = new WebSocket(`${WS_URL}/ws/meetings/${opts.meetingId}`);
        ws.binaryType = 'arraybuffer';
        wsRef.current = ws;

        const connectedProvider = await new Promise<string>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('WebSocket connection timeout')), 6000);
          ws.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data));
              if (msg.type === 'connection_status') {
                clearTimeout(timeout);
                setWsStatus('connected');
                setSttMode(msg.sttProvider || 'mock');
                resolve(msg.sttProvider || 'mock');
              } else if (msg.type === 'transcript' && msg.segment) {
                opts.onTranscript(msg.segment as TranscriptSegment);
              } else if (msg.type === 'live_insight' && msg.insight) {
                opts.onLiveInsight?.(msg.insight as LiveInsight);
              } else if (msg.type === 'error') {
                setError(msg.message || 'Transcription error');
              }
            } catch {
              // Ignore non-JSON
            }
          };
          ws.onerror = () => {
            clearTimeout(timeout);
            setWsStatus('error');
            reject(new Error('WebSocket connection failed'));
          };
        });

        // Re-bind message handler for ongoing transcripts
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'transcript' && msg.segment) {
              opts.onTranscript(msg.segment as TranscriptSegment);
            } else if (msg.type === 'live_insight' && msg.insight) {
              opts.onLiveInsight?.(msg.insight as LiveInsight);
            } else if (msg.type === 'error') {
              setError(msg.message || 'Transcription error');
            }
          } catch {
            // Ignore
          }
        };

        // AudioContext for PCM streaming + mixing mic & tab for MediaRecorder
        let audioCtx: AudioContext;
        try {
          audioCtx = new AudioContext({ sampleRate: 16000 });
        } catch {
          audioCtx = new AudioContext();
        }
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        audioCtxRef.current = audioCtx;
        await audioCtx.audioWorklet.addModule('/pcm-processor.js');

        const mixedDest = audioCtx.createMediaStreamDestination();

        const wireStreamToWorklet = (
          stream: MediaStream,
          sourceTag: 0 | 1
        ) => {
          const sourceNode = audioCtx.createMediaStreamSource(stream);
          sourceNode.connect(mixedDest);

          const workletNode = new AudioWorkletNode(audioCtx, 'pcm-processor');
          workletNode.port.onmessage = (e) => {
            const { pcm16, rms } = e.data as { pcm16: ArrayBuffer; rms: number };
            setAudioLevel((prev) => Math.max(rms * 4, prev * 0.7));
            if (ws.readyState === WebSocket.OPEN) {
              const frame = new ArrayBuffer(9 + pcm16.byteLength);
              const view = new DataView(frame);
              view.setUint8(0, sourceTag);
              view.setFloat64(1, Date.now(), false);
              new Uint8Array(frame, 9).set(new Uint8Array(pcm16));
              ws.send(frame);
            }
          };
          sourceNode.connect(workletNode);
          // Connect to silent gain to keep AudioWorklet ticking in Chrome/Edge
          const silentGain = audioCtx.createGain();
          silentGain.gain.value = 0;
          workletNode.connect(silentGain);
          silentGain.connect(audioCtx.destination);
        };

        if (micStream) wireStreamToWorklet(micStream, 0);
        if (tabStream) wireStreamToWorklet(tabStream, 1);

        // Start MediaRecorder on the mixed stream so playback has all audio
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm';
        const recorder = new MediaRecorder(mixedDest.stream, { mimeType });
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };
        recorder.start(1000);
        mediaRecorderRef.current = recorder;

        // If server has no Deepgram key (mock mode), use Chrome/Edge Web Speech API
        // for live microphone transcription so it works immediately out of the box!
        if (connectedProvider === 'mock' && (opts.source === 'microphone' || opts.source === 'both')) {
          const win = window as unknown as {
            SpeechRecognition?: new () => SpeechRecognitionLike;
            webkitSpeechRecognition?: new () => SpeechRecognitionLike;
          };
          const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
          if (SpeechRec) {
            const rec = new SpeechRec();
            rec.continuous = true;
            rec.interimResults = true;
            rec.lang = opts.language === 'auto' ? 'en-US' : opts.language;
            let utteranceStartSec = 0;

            rec.onresult = (event) => {
              const res = event.results[event.resultIndex];
              if (!res) return;
              const text = res[0].transcript.trim();
              if (!text) return;
              const nowSec = (Date.now() - startedAtMsRef.current) / 1000;
              if (utteranceStartSec === 0) utteranceStartSec = Math.max(0, nowSec - 1);

              if (ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: 'client_transcript',
                    sourceType: 'microphone',
                    speakerId: 'speaker_0',
                    text,
                    startTime: utteranceStartSec,
                    endTime: nowSec,
                    isFinal: res.isFinal,
                    capturedAtMs: Date.now() - 180,
                  })
                );
              }
              if (res.isFinal) utteranceStartSec = 0;
            };

            rec.onend = () => {
              if (!isStoppingRef.current) {
                try {
                  rec.start();
                } catch {
                  // Ignore restart error
                }
              }
            };

            try {
              rec.start();
              recognitionRef.current = rec;
              setSttMode('browser-speech');
            } catch {
              // Ignore if blocked
            }
          }
        }

        setIsRecording(true);
      } catch (err) {
        cleanupStreams();
        const msg = err instanceof Error ? err.message : 'Failed to start recording';
        setError(msg);
        throw err;
      }
    },
    [cleanupStreams]
  );

  const stop = useCallback(async (): Promise<Blob | null> => {
    isStoppingRef.current = true;
    setIsRecording(false);
    setAudioLevel(0);

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }

    const audioBlob = await new Promise<Blob | null>((resolve) => {
      const rec = mediaRecorderRef.current;
      if (!rec || rec.state === 'inactive') {
        resolve(
          recordedChunksRef.current.length > 0
            ? new Blob(recordedChunksRef.current, { type: 'audio/webm' })
            : null
        );
        return;
      }
      rec.onstop = () => {
        resolve(
          recordedChunksRef.current.length > 0
            ? new Blob(recordedChunksRef.current, { type: 'audio/webm' })
            : null
        );
      };
      rec.stop();
    });
    mediaRecorderRef.current = null;

    if (audioCtxRef.current) {
      await audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsStatus('idle');

    cleanupStreams();
    return audioBlob;
  }, [cleanupStreams]);

  const sendSimulatedLine = useCallback(
    (speakerId: string, text: string) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const nowSec = (Date.now() - startedAtMsRef.current) / 1000;
      ws.send(
        JSON.stringify({
          type: 'client_transcript',
          sourceType: 'microphone',
          speakerId,
          text,
          startTime: Math.max(0, nowSec - 1.5),
          endTime: nowSec,
          isFinal: true,
          capturedAtMs: Date.now() - 120,
        })
      );
    },
    []
  );

  return {
    isRecording,
    audioLevel,
    wsStatus,
    sttMode,
    detectedPlatform,
    error,
    start,
    stop,
    sendSimulatedLine,
  };
}
