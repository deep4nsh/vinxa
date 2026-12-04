import type {
  AudioSourceMode,
  Highlight,
  Meeting,
  MeetingDetail,
  MeetingNotes,
  QAResponse,
  Speaker,
} from '@vinxa/shared';

export function getApiUrl(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')) {
    return 'https://vinxa-jn4t.onrender.com';
  }
  return 'http://localhost:4000';
}

export function getWsUrl(): string {
  if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')) {
    return 'wss://vinxa-jn4t.onrender.com';
  }
  return 'ws://localhost:4000';
}

export const API_URL = getApiUrl();
export const WS_URL = getWsUrl();

const SESSION_KEY = 'vinxa_session_token';

export function getSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  if (hash.startsWith('#session=')) {
    const token = decodeURIComponent(hash.slice('#session='.length));
    if (token) {
      window.localStorage.setItem(SESSION_KEY, token);
    }
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return token || null;
  }
  return window.localStorage.getItem(SESSION_KEY);
}

export function clearSessionToken(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(SESSION_KEY);
  }
}

export function authHeaders(): Record<string, string> {
  const token = getSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiUrl()}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body instanceof Blob ? {} : { 'Content-Type': 'application/json' }),
      ...authHeaders(),
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(errText || `Request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () =>
    request<{ ok: boolean; sttProvider: string; llmProvider: string }>(
      '/api/health'
    ),

  createMeeting: (body: {
    title: string;
    agenda?: string | null;
    language?: string;
    audioSource: AudioSourceMode;
  }) =>
    request<Meeting>('/api/meetings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listMeetings: (q?: string) =>
    request<Meeting[]>(
      `/api/meetings${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),

  getMeeting: (id: string) => request<MeetingDetail>(`/api/meetings/${id}`),

  updateMeeting: (
    id: string,
    body: { title?: string; agenda?: string | null }
  ) =>
    request<Meeting>(`/api/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteMeeting: (id: string) =>
    request<{ deleted: boolean }>(`/api/meetings/${id}`, { method: 'DELETE' }),

  uploadAudio: async (id: string, blob: Blob) => {
    const res = await fetch(`${API_URL}/api/meetings/${id}/audio`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'audio/webm' },
      body: blob,
    });
    if (!res.ok) throw new Error('Failed to upload audio');
    return res.json() as Promise<{ ok: boolean; audioUrl: string }>;
  },

  stopMeeting: (id: string, durationSec: number) =>
    request<MeetingDetail>(`/api/meetings/${id}/stop`, {
      method: 'POST',
      body: JSON.stringify({ durationSec }),
    }),

  regenerateNotes: (id: string) =>
    request<MeetingDetail>(`/api/meetings/${id}/notes/generate`, {
      method: 'POST',
    }),

  renameSpeaker: (meetingId: string, speakerId: string, displayName: string) =>
    request<{ speakers: Speaker[] }>(
      `/api/meetings/${meetingId}/speakers/${encodeURIComponent(speakerId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ displayName }),
      }
    ),

  addHighlight: (
    meetingId: string,
    body: { title: string; timestamp: number; segmentId?: string | null }
  ) =>
    request<Highlight>(`/api/meetings/${meetingId}/highlights`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateActionItem: (
    meetingId: string,
    actionId: string,
    patch: { owner?: string | null; deadline?: string | null; completed?: boolean }
  ) =>
    request<{ notes: MeetingNotes }>(
      `/api/meetings/${meetingId}/actions/${encodeURIComponent(actionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  shareMeeting: (id: string) =>
    request<{ shareToken: string }>(`/api/meetings/${id}/share`, {
      method: 'POST',
    }),

  revokeShare: (id: string) =>
    request<{ revoked: boolean }>(`/api/meetings/${id}/share`, {
      method: 'DELETE',
    }),

  getSharedMeeting: (token: string) =>
    request<MeetingDetail>(`/api/shared/${encodeURIComponent(token)}`),

  sendWebhook: (id: string, webhookUrl: string) =>
    request<{ ok: boolean; status: number }>(`/api/meetings/${id}/webhook`, {
      method: 'POST',
      body: JSON.stringify({ webhookUrl }),
    }),

  askQA: (question: string) =>
    request<QAResponse>('/api/qa', {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  getCalendarSettings: () =>
    request<{ icsUrl: string; reminderEmail: string; leadMinutes: number }>(
      '/api/calendar/settings'
    ),

  saveCalendarSettings: (body: {
    icsUrl: string;
    reminderEmail: string;
    leadMinutes: number;
  }) =>
    request<{ icsUrl: string; reminderEmail: string; leadMinutes: number }>(
      '/api/calendar/settings',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  getCalendarEvents: () =>
    request<{
      events: Array<{
        uid: string;
        title: string;
        startTime: string;
        endTime: string | null;
        meetingUrl: string | null;
        description: string | null;
      }>;
      googleConnected?: boolean;
      error?: string;
    }>('/api/calendar/events'),

  getAuthMe: () =>
    request<{
      user: {
        id: string;
        googleId: string;
        email: string;
        name: string;
        avatarUrl: string | null;
      } | null;
      googleConfigured: boolean;
    }>('/api/auth/me'),

  logout: async () => {
    clearSessionToken();
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  sendCalendarNotify: (body: {
    to: string;
    eventTitle: string;
    startTime: string;
    launchUrl: string;
    meetingUrl?: string | null;
  }) =>
    request<{ sent: boolean; provider: string; note?: string }>(
      '/api/calendar/notify',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  getDecisionDrift: (meetingId: string) =>
    request<{
      items: Array<{
        decisionId: string;
        currentText: string;
        previousText: string;
        previousMeetingId: string;
        previousMeetingTitle: string;
        previousMeetingDate: string;
        kind: 'updated' | 'conflict';
      }>;
    }>(`/api/meetings/${encodeURIComponent(meetingId)}/drift`),
};
