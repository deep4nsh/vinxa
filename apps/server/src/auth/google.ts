import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { db } from '../db.js';
import { config } from '../config.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    google_id TEXT UNIQUE NOT NULL,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    avatar_url TEXT,
    access_token TEXT,
    refresh_token TEXT,
    token_expires_at INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

export interface AuthUser {
  id: string;
  googleId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

interface UserRow {
  id: string;
  google_id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: number | null;
}

const COOKIE_NAME = 'vinxa_session';

export function signSession(userId: string): string {
  const sig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(userId)
    .digest('hex');
  return `${userId}.${sig}`;
}

function verifySession(token: string): string | null {
  const dot = token.indexOf('.');
  if (dot === -1) return null;
  const userId = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(userId)
    .digest('hex');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  return userId;
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    out[k] = v;
  }
  return out;
}

export function getSessionUser(req: Request): (AuthUser & {
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: number | null;
}) | null {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const cookies = parseCookies(req);
  const token = bearerToken || cookies[COOKIE_NAME];
  if (!token) return null;
  const userId = verifySession(token);
  if (!userId) return null;

  const row = db
    .prepare(`SELECT * FROM users WHERE id = ?`)
    .get(userId) as unknown as UserRow | undefined;
  if (!row) return null;

  return {
    id: row.id,
    googleId: row.google_id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    tokenExpiresAt: row.token_expires_at,
  };
}

export function setSessionCookie(res: Response, userId: string): void {
  const value = signSession(userId);
  const isHttps = config.corsOrigin.startsWith('https://');
  res.cookie(COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  const isHttps = config.corsOrigin.startsWith('https://');
  res.clearCookie(COOKIE_NAME, {
    path: '/',
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
  });
}

export function buildGoogleAuthUrl(): string {
  const params = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: config.googleRedirectUri,
    response_type: 'code',
    scope: [
      'openid',
      'email',
      'profile',
      'https://www.googleapis.com/auth/calendar.readonly',
    ].join(' '),
    access_type: 'offline',
    prompt: 'consent',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string): Promise<AuthUser> {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: config.googleRedirectUri,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google token exchange failed: ${await tokenRes.text()}`);
  }

  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!userRes.ok) {
    throw new Error(`Google userinfo failed: ${await userRes.text()}`);
  }

  const profile = (await userRes.json()) as {
    id: string;
    email: string;
    name: string;
    picture?: string;
  };

  const now = new Date().toISOString();
  const expiresAt = Date.now() + (tokens.expires_in ?? 3600) * 1000;

  const existing = db
    .prepare(`SELECT id, refresh_token FROM users WHERE google_id = ?`)
    .get(profile.id) as { id: string; refresh_token: string | null } | undefined;

  const userId = existing?.id || crypto.randomUUID();
  const refreshToken = tokens.refresh_token || existing?.refresh_token || null;

  db.prepare(
    `
    INSERT INTO users (id, google_id, email, name, avatar_url, access_token, refresh_token, token_expires_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(google_id) DO UPDATE SET
      email = excluded.email,
      name = excluded.name,
      avatar_url = excluded.avatar_url,
      access_token = excluded.access_token,
      refresh_token = COALESCE(excluded.refresh_token, users.refresh_token),
      token_expires_at = excluded.token_expires_at,
      updated_at = excluded.updated_at
    `
  ).run(
    userId,
    profile.id,
    profile.email,
    profile.name,
    profile.picture ?? null,
    tokens.access_token,
    refreshToken,
    expiresAt,
    now,
    now
  );

  return {
    id: userId,
    googleId: profile.id,
    email: profile.email,
    name: profile.name,
    avatarUrl: profile.picture ?? null,
  };
}

export async function getValidGoogleAccessToken(userId: string): Promise<string | null> {
  const row = db
    .prepare(`SELECT access_token, refresh_token, token_expires_at FROM users WHERE id = ?`)
    .get(userId) as
    | { access_token: string | null; refresh_token: string | null; token_expires_at: number | null }
    | undefined;
  if (!row) return null;

  if (row.access_token && row.token_expires_at && row.token_expires_at > Date.now() + 60_000) {
    return row.access_token;
  }

  if (!row.refresh_token || !config.googleClientId || !config.googleClientSecret) {
    return row.access_token;
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      refresh_token: row.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as { access_token: string; expires_in?: number };
  const newExpires = Date.now() + (data.expires_in ?? 3600) * 1000;
  db.prepare(
    `UPDATE users SET access_token = ?, token_expires_at = ?, updated_at = ? WHERE id = ?`
  ).run(data.access_token, newExpires, new Date().toISOString(), userId);

  return data.access_token;
}
