# Vinxa — Autonomous Meeting Intelligence & Escape Bot

> **AI-powered meeting bot that automatically joins your Google Meet calls from Google Calendar, captures every participant, speaker-attributed transcript, and in-call chat—even across overlapping meetings—and delivers executive PDF reports & transcripts following a strict Member → Host → Super Admin hierarchy.**

---

## The Problem
1. **Overlapping Meetings:** When a host or manager has two meetings at the same time, they can only attend one and miss everything from the other.
2. **Fragmented Follow-ups:** Action items, decisions, and participant lists get lost unless someone manually writes and emails notes afterward.
3. **Access & Privacy:** Team members should only receive transcripts for meetings they were part of, hosts need visibility across all their meetings, and organization admins need a central audit portal.

## Our Solution: Vinxa + Escape Bot
Vinxa connects to **Google Calendar**, automatically dispatches **Escape Bot** when meetings start, transcribes live audio in real time, extracts structured intelligence using **Adaption Labs** & **Gnani AI**, and emails a formatted **A4 PDF + full transcript** via **Resend**.

---

## Key Features

### 1. Autonomous Calendar-Driven Meet Bot (`Escape Bot`)
- **Auto-Join Scheduler:** Polls connected Google Calendars and `.ics` feeds every 30 seconds and automatically requests to join when a scheduled meeting starts.
- **Concurrent Multi-Meeting Support:** Uses a reference-counted shared Chrome `BrowserContext` so multiple overlapping meetings run simultaneously in isolated tabs—you can attend Meeting 1 yourself while Escape Bot covers Meeting 2 (and 3, 4…) in parallel.
- **Strict Single-Bot Deduplication:** Normalizes Meet URLs and deduplicates active/scheduled sessions so **only one bot** ever joins a call, even if multiple teammates share the same calendar invite.
- **Full Call Capture:** Hooks WebRTC `RTCPeerConnection` audio streams (16kHz PCM16), tracks live participant join/leave events, attributes active speakers, and captures in-call chat messages.

### 2. Multi-Provider Speech & AI Stack
- **Speech-to-Text (STT):**
  - **Deepgram Nova-2** (low-latency streaming with diarization & endpointing)
  - **Gnani AI (`prisma-v3.0`)** (multilingual & Indian-accent optimized STT + `timbre-v2.5` TTS)
  - **Groq Whisper Large v3 Turbo** & **WhisperLive** + Google Meet live-caption fallback
- **Meeting Intelligence (LLM):**
  - **Adaption Labs (`stack/gemma-4-31b-it-1`)** via `/api/v1/responses` with self-improvement enabled
  - Automatic fallback chain: **Gnani (`evon-v3.5`)**, Gemini, OpenAI, Groq, and local Ollama
  - Produces structured **Executive Summary**, **Key Discussion Points**, **Decisions**, **Action Items (with Owner & Deadline)**, **Unresolved Questions**, and powers **Ask Past Meetings (Q&A)**.

### 3. Hierarchical Delivery & Super Admin Portal
- **Members (Calendar Attendees):** Receive **only** that specific meeting's summary, A4 PDF report, and full transcript.
- **Host / Admin:** Receives reports & transcripts for **all** meetings they host—including concurrent meetings they couldn't attend.
- **Super Admin Portal (`/admin`):** Protected by Google OAuth + `super_admins` allowlist; lets Super Admins manage admin access and inspect, download PDFs, or send reports for **every meeting** across the system.
- **Resend Email + A4 PDF Reports:** Generates a print-ready A4 PDF via headless Chromium and sends it as an attachment alongside an HTML executive report via **Resend**, with a dedicated **Send Report** modal for managing recipients and downloading PDFs.

---

## Architecture

```mermaid
flowchart LR
    Cal["Google Calendar / ICS"] -->|"Auto-Join Scheduler"| Mgr["Bot Manager (Single-Bot Lock)"]
    Mgr -->|"Concurrent Tabs"| Bot["Escape Bot (Playwright + Chrome)"]
    Bot -->|"WebRTC 16kHz PCM16"| STT["STT Chain (Deepgram / Gnani / Groq)"]
    STT -->|"Live Segments"| WS["WebSocket Gateway + SQLite"]
    WS -->|"Transcript"| AI["Adaption Labs / Gnani LLM"]
    AI -->|"Notes & Q&A"| PDF["A4 PDF Generator"]
    PDF -->|"Resend API"| Mail["Members / Host / Super Admins"]
    WS --> UI["Next.js Workspace & /admin Portal"]
```

---

## Monorepo Structure

```text
vinxa/
├── packages/shared/          # Shared TypeScript types & Zod schemas
├── apps/server/              # Express + WebSocket + SQLite API server
│   └── src/
│       ├── auth/             # Google OAuth & session management
│       ├── calendar/         # Google Calendar API & ICS attendee extraction
│       ├── bot/              # Escape Bot (Playwright, Recall, Scheduler, PDF, Resend)
│       ├── stt/              # Deepgram, Gnani, Groq Whisper, WhisperLive
│       ├── ai/               # Adaption Labs, summarizer, Q&A, decision drift
│       └── routes/           # /api/meetings, /api/bot, /api/admin
└── apps/web/                 # Next.js 16 + Tailwind CSS frontend
    └── src/
        ├── app/admin/        # Super Admin Portal (/admin)
        └── components/       # Workspace, CalendarView, SendReportModal, SuperAdminPortal
```

---

## Quick Start (Local Demo)

### 1. Install & Build
```bash
npm install
npm run build
```

### 2. Configure `.env`
Set the keys in `.env`:
- **Google OAuth & Calendar:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- **Voice / STT:** `DEEPGRAM_API_KEY`, `GNANI_API_KEY`, `GROQ_API_KEY` (`STT_PROVIDER=auto` or `gnani`)
- **Intelligence (LLM):** `ADAPTION_API_KEY`, `ADAPTION_MODEL=stack/gemma-4-31b-it-1`
- **Email & PDF Delivery:** `RESEND_API_KEY`, `REMINDER_FROM_EMAIL`
- **Super Admin & Bot:** `SUPER_ADMIN_EMAILS`, `BOT_NAME=Escape Bot`, `BOT_HEADLESS=false`

### 3. Run
```bash
npm run dev
```
- **Workspace & Calendar:** `http://localhost:3000`
- **Super Admin Portal:** `http://localhost:3000/admin`
- **API Server:** `http://localhost:4000`

### 4. Demo Flow for Jury
1. Open `http://localhost:3000` and click **Sign in with Google** in the sidebar.
2. Go to **Calendar & Reminders** and click **Bot Google Sign-In** once to sign the bot's Chrome profile into Google.
3. Schedule a Google Calendar event with a Meet link (or paste any Meet URL in the **Meet Bot** bar and click **Send Bot to Meet**).
4. **Escape Bot** joins, captures live participants and speaker-attributed transcripts in real time, and pushes them live to the Studio.
5. Click **Leave & Finalize** (or end the call) → **Adaption Labs** generates structured notes, **Playwright** renders the A4 PDF, and **Send Report** emails the PDF + transcript to members via **Resend**.
6. Open `http://localhost:3000/admin` to view all meetings globally and manage Super Admins.
