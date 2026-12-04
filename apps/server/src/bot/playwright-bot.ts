import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { BotChatMessage, BotParticipant } from '@vinxa/shared';
import { config } from '../config.js';
import {
  addTranscriptSegment,
  getBotSession,
  renameSpeaker,
  updateBotSession,
  updateMeeting,
} from '../db.js';
import { createSpeechProviderChain, SpeechProvider } from '../stt/index.js';
import { broadcastToMeeting } from '../ws/gateway.js';
import { ensureBotMeetingNotes, sendMeetingReport } from './report.js';

interface RunningPlaywrightBot {
  botId: string;
  meetingId: string;
  language: string;
  context: BrowserContext;
  page: Page;
  provider: SpeechProvider | null;
  providerInitStarted: boolean;
  pollTimer: NodeJS.Timeout | null;
  activeSpeakerName: string;
  knownParticipantNames: string[];
  hasJoined: boolean;
  startedAtMs: number;
  stopped: boolean;
}

const activeBots = new Map<string, RunningPlaywrightBot>();
let sharedContext: BrowserContext | null = null;
let sharedContextPromise: Promise<BrowserContext> | null = null;

async function acquireSharedContext(): Promise<BrowserContext> {
  if (sharedContext) return sharedContext;
  if (sharedContextPromise) return sharedContextPromise;

  fs.mkdirSync(config.botProfileDir, { recursive: true });
  sharedContextPromise = chromium
    .launchPersistentContext(config.botProfileDir, {
      headless: config.botHeadless,
      channel: hasSystemChrome() ? 'chrome' : undefined,
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--autoplay-policy=no-user-gesture-required',
      ],
      permissions: ['microphone', 'camera'],
      viewport: { width: 1280, height: 800 },
    })
    .then((ctx) => {
      sharedContext = ctx;
      ctx.on('close', () => {
        sharedContext = null;
        sharedContextPromise = null;
      });
      return ctx;
    })
    .finally(() => {
      sharedContextPromise = null;
    });

  return sharedContextPromise;
}

async function releaseSharedContextIfIdle(): Promise<void> {
  if (activeBots.size === 0 && sharedContext) {
    const ctx = sharedContext;
    sharedContext = null;
    await ctx.close().catch(() => {});
  }
}

function hasSystemChrome(): boolean {
  if (process.platform === 'darwin') {
    return fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  }
  return false;
}

async function initTabSpeechProvider(
  bot: RunningPlaywrightBot,
  language: string
): Promise<SpeechProvider | null> {
  const candidates = createSpeechProviderChain(language, 'tab');
  for (const candidate of candidates) {
    if (candidate.name === 'mock') continue;
    candidate.onTranscript((ev) => {
      if (!ev.isFinal || !ev.text.trim()) return;
      const nonBotParticipants = bot.knownParticipantNames.filter(
        (n) => n.toLowerCase() !== config.botName.toLowerCase()
      );
      const speakerName =
        bot.activeSpeakerName ||
        (nonBotParticipants.length === 1 ? nonBotParticipants[0] : 'Participant');
      const speakerId = `meet_${speakerName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      renameSpeaker(bot.meetingId, speakerId, speakerName);
      const saved = addTranscriptSegment({
        id: crypto.randomUUID(),
        meetingId: bot.meetingId,
        speakerId,
        sourceType: 'tab',
        text: ev.text.trim(),
        startTime: ev.startTime,
        endTime: ev.endTime,
        isFinal: true,
      });
      broadcastToMeeting(bot.meetingId, { type: 'transcript', segment: saved });
    });
    candidate.onError((err) => {
      console.error(`[Bot ${bot.botId}] STT error (${candidate.name}):`, err.message);
    });
    try {
      await candidate.connect();
      return candidate;
    } catch {
      await candidate.close().catch(() => {});
    }
  }
  return null;
}

export async function startPlaywrightBot(input: {
  botId: string;
  meetingId: string;
  meetingUrl: string;
  language: string;
}): Promise<void> {
  const { botId, meetingId, meetingUrl, language } = input;
  fs.mkdirSync(config.botProfileDir, { recursive: true });
  updateBotSession(botId, { status: 'joining' });

  let context: BrowserContext;
  try {
    context = await acquireSharedContext();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to launch browser';
    updateBotSession(botId, {
      status: 'failed',
      error: `Browser launch failed: ${message}. Run "npx playwright install chromium" or install Google Chrome.`,
      endedAt: new Date().toISOString(),
    });
    updateMeeting(meetingId, { status: 'failed', endedAt: new Date().toISOString() });
    return;
  }

  const page = await context.newPage();
  const bot: RunningPlaywrightBot = {
    botId,
    meetingId,
    language,
    context,
    page,
    provider: null,
    providerInitStarted: false,
    pollTimer: null,
    activeSpeakerName: '',
    knownParticipantNames: [],
    hasJoined: false,
    startedAtMs: Date.now(),
    stopped: false,
  };
  activeBots.set(botId, bot);

  try {
    // Expose audio callback from browser WebRTC tap -> Node STT
    await page.exposeFunction('__vinxaOnAudio', (b64: string) => {
      if (bot.stopped || !bot.provider) return;
      const buf = Buffer.from(b64, 'base64');
      bot.provider.sendAudio(buf);
    });

    // Hook RTCPeerConnection before Meet scripts load to tap all remote audio tracks
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      const OrigRTC = window.RTCPeerConnection;
      if (!OrigRTC) return;
      let audioCtx: AudioContext | null = null;
      let processor: ScriptProcessorNode | null = null;
      const connectedTrackIds = new Set<string>();

      function ensurePipeline() {
        if (audioCtx) return;
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        try {
          audioCtx = new Ctx({ sampleRate: 16000 });
        } catch {
          audioCtx = new Ctx();
        }
        processor = audioCtx.createScriptProcessor(4096, 1, 1);
        let phase = 0;
        processor.onaudioprocess = (ev) => {
          const input = ev.inputBuffer.getChannelData(0);
          const ratio = (audioCtx?.sampleRate || 16000) / 16000;
          const outSamples: number[] = [];
          let sum = 0;
          if (Math.abs(ratio - 1) < 0.01) {
            for (let i = 0; i < input.length; i++) {
              const s = Math.max(-1, Math.min(1, input[i]));
              outSamples.push(s < 0 ? s * 0x8000 : s * 0x7fff);
              sum += Math.abs(s);
            }
          } else {
            let pos = phase;
            while (pos < input.length) {
              const start = Math.floor(pos);
              const end = Math.min(input.length, Math.ceil(pos + ratio));
              let acc = 0;
              let count = 0;
              for (let j = start; j < end; j++) {
                acc += input[j];
                count++;
              }
              const s = Math.max(-1, Math.min(1, count > 0 ? acc / count : input[start]));
              outSamples.push(s < 0 ? s * 0x8000 : s * 0x7fff);
              sum += Math.abs(s);
              pos += ratio;
            }
            phase = pos - input.length;
          }
          if (sum < 0.001 || outSamples.length === 0) return; // skip silence
          const pcm16 = new Int16Array(outSamples);
          const bytes = new Uint8Array(pcm16.buffer);
          let bin = '';
          for (let i = 0; i < bytes.length; i++) {
            bin += String.fromCharCode(bytes[i]);
          }
          const fn = (window as unknown as { __vinxaOnAudio?: (b: string) => void }).__vinxaOnAudio;
          if (fn) fn(btoa(bin));
        };
        const gain = audioCtx.createGain();
        gain.gain.value = 0;
        processor.connect(gain);
        gain.connect(audioCtx.destination);
      }

      function tapTrack(track: MediaStreamTrack) {
        if (track.kind !== 'audio' || connectedTrackIds.has(track.id)) return;
        connectedTrackIds.add(track.id);
        ensurePipeline();
        if (!audioCtx || !processor) return;
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        const stream = new MediaStream([track]);
        const src = audioCtx.createMediaStreamSource(stream);
        src.connect(processor);
      }

      const WrappedRTC = function (this: RTCPeerConnection, ...args: ConstructorParameters<typeof RTCPeerConnection>) {
        const pc = new OrigRTC(...args);
        pc.addEventListener('track', (ev) => {
          if (ev.track) tapTrack(ev.track);
        });
        return pc;
      } as unknown as typeof RTCPeerConnection;
      WrappedRTC.prototype = OrigRTC.prototype;
      window.RTCPeerConnection = WrappedRTC;
    });

    await page.goto(meetingUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });

    const seenCaptions = new Set<string>();
    const seenChatIds = new Set<string>();
    const participantMap = new Map<string, BotParticipant>();
    const chatList: BotChatMessage[] = [];
    let captionsEnabled = false;

    const tick = async () => {
      if (bot.stopped) return;
      try {
        // 1. Pre-join: only run before the bot has entered the call
        if (!bot.hasJoined) {
          await page
            .evaluate(() => {
              const dismissBtn = Array.from(document.querySelectorAll('button')).find((b) =>
                /dismiss|got it|continue without/i.test(b.textContent || '')
              );
              if (dismissBtn) (dismissBtn as HTMLButtonElement).click();

              const mediaButtons = document.querySelectorAll(
                '[aria-label*="Turn off microphone" i], [aria-label*="Turn off camera" i]'
              );
              mediaButtons.forEach((btn) => (btn as HTMLButtonElement).click());
            })
            .catch(() => {});

          const nameLocator = page
            .locator('input[placeholder*="name" i], input[aria-label*="Your name" i]')
            .first();
          if ((await nameLocator.count()) > 0 && (await nameLocator.isVisible().catch(() => false))) {
            const currentVal = await nameLocator.inputValue().catch(() => '');
            if (!currentVal) {
              await nameLocator.fill(config.botName).catch(() => {});
            }
          }

          const joinLocator = page
            .locator('button:has-text("Join now"), button:has-text("Ask to join")')
            .first();
          if (
            (await joinLocator.count()) > 0 &&
            (await joinLocator.isVisible().catch(() => false)) &&
            (await joinLocator.isEnabled().catch(() => false))
          ) {
            await joinLocator.click().catch(() => {});
          }
        }

        // 2. Inspect live Meet state (waiting room, in call, ended, participants, speaker, captions, chat)
        const state = await page.evaluate(() => {
          const bodyText = document.body?.innerText || '';
          const isBlocked = /you can't join this video call|sign in to join/i.test(bodyText);
          const isWaiting = /asking to be let in|waiting for someone to let you in/i.test(bodyText);
          const isEnded =
            /you left the meeting|the meeting has ended|you were removed from the meeting/i.test(
              bodyText
            );
          const inCall = Boolean(
            document.querySelector('[aria-label*="Leave call" i], [data-call-ended="false"]')
          );

          // Collect participant names from People list & video tiles
          const names = new Set<string>();
          document
            .querySelectorAll('[data-participant-id], [role="listitem"] [data-self-name], [data-self-name]')
            .forEach((el) => {
              const txt = (
                el.getAttribute('data-self-name') ||
                el.querySelector('[data-self-name]')?.textContent ||
                el.textContent ||
                ''
              )
                .split('\n')[0]
                .trim();
              if (txt && txt.length < 80 && !/^(you|more_vert|mic_off|videocam_off)$/i.test(txt)) {
                names.add(txt);
              }
            });

          // Try to detect active speaker from Meet tile or caption block
          let activeSpeaker = '';
          const captionBlocks = Array.from(
            document.querySelectorAll('[jsname="YSxPC"], [aria-live="polite"] > div')
          );
          const captions: Array<{ speaker: string; text: string }> = [];
          for (const block of captionBlocks) {
            const speakerEl = block.querySelector('img + div, [class*="name" i], span');
            const sp = (speakerEl?.textContent || '').trim();
            const full = (block.textContent || '').trim();
            const txt = sp && full.startsWith(sp) ? full.slice(sp.length).trim() : full;
            if (txt) {
              captions.push({ speaker: sp || 'Participant', text: txt });
              if (sp) activeSpeaker = sp;
            }
          }

          // Collect chat messages if visible
          const chats: Array<{ sender: string; text: string }> = [];
          document.querySelectorAll('[data-message-text], [jsname="Ypafjf"]').forEach((el) => {
            const text = (el.textContent || '').trim();
            const parent = el.closest('[data-sender-name]') || el.parentElement;
            const sender =
              parent?.getAttribute('data-sender-name') ||
              parent?.previousElementSibling?.textContent?.trim() ||
              'Participant';
            if (text) chats.push({ sender, text });
          });

          return {
            isBlocked,
            isWaiting,
            isEnded,
            inCall,
            names: Array.from(names),
            activeSpeaker,
            captions,
            chats,
          };
        });

        if (state.isBlocked) {
          updateBotSession(botId, {
            status: 'failed',
            error:
              'Google Meet blocked anonymous guest join. Sign into a Google account in the bot Chrome profile (set BOT_HEADLESS=false in .env and restart) so the bot can join.',
            endedAt: new Date().toISOString(),
          });
          await leavePlaywrightBot(botId);
          return;
        }

        if (state.isEnded) {
          await leavePlaywrightBot(botId);
          return;
        }

        if (state.isWaiting) {
          updateBotSession(botId, { status: 'waiting_room' });
        } else if (state.inCall) {
          bot.hasJoined = true;
          updateBotSession(botId, { status: 'in_call' });

          // Connect STT lazily once admitted to the call
          if (!bot.providerInitStarted) {
            bot.providerInitStarted = true;
            bot.provider = await initTabSpeechProvider(bot, bot.language);
          }

          // Enable Google Meet captions automatically as fallback when no external STT key is active
          if (!captionsEnabled && !bot.provider) {
            captionsEnabled = true;
            await page
              .evaluate(() => {
                const ccBtn = document.querySelector(
                  '[aria-label*="Turn on captions" i]'
                ) as HTMLButtonElement | null;
                if (ccBtn) ccBtn.click();
              })
              .catch(() => {});
          }
        }

        if (state.activeSpeaker) {
          bot.activeSpeakerName = state.activeSpeaker;
        }
        if (state.names.length > 0) {
          bot.knownParticipantNames = state.names;
        }

        const nowIso = new Date().toISOString();
        let participantsChanged = false;
        const currentSet = new Set(state.names);
        for (const name of state.names) {
          if (!participantMap.has(name)) {
            participantMap.set(name, { name, joinedAt: nowIso, leftAt: null });
            participantsChanged = true;
          } else {
            const existing = participantMap.get(name)!;
            if (existing.leftAt) {
              existing.leftAt = null;
              participantsChanged = true;
            }
          }
          const speakerId = `meet_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
          renameSpeaker(meetingId, speakerId, name);
        }
        for (const [name, p] of participantMap.entries()) {
          if (!currentSet.has(name) && !p.leftAt && state.inCall && state.names.length > 0) {
            p.leftAt = nowIso;
            participantsChanged = true;
          }
        }

        let chatsChanged = false;
        for (const c of state.chats) {
          const key = `${c.sender}::${c.text}`;
          if (!seenChatIds.has(key)) {
            seenChatIds.add(key);
            chatList.push({
              id: crypto.randomUUID(),
              sender: c.sender,
              text: c.text,
              timestamp: nowIso,
            });
            chatsChanged = true;
          }
        }

        if (participantsChanged || chatsChanged) {
          updateBotSession(botId, {
            participants: Array.from(participantMap.values()),
            chatMessages: chatList,
          });
        }

        // Fallback: if no external STT provider is connected, save Meet live captions
        if (!bot.provider && state.captions.length > 0) {
          const elapsedSec = (Date.now() - bot.startedAtMs) / 1000;
          for (const cap of state.captions) {
            const key = `${cap.speaker}::${cap.text}`;
            if (seenCaptions.has(key)) continue;
            seenCaptions.add(key);
            const speakerId = `meet_${cap.speaker.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
            renameSpeaker(meetingId, speakerId, cap.speaker);
            const saved = addTranscriptSegment({
              id: crypto.randomUUID(),
              meetingId,
              speakerId,
              sourceType: 'tab',
              text: cap.text,
              startTime: elapsedSec,
              endTime: elapsedSec + 2,
              isFinal: true,
            });
            broadcastToMeeting(meetingId, { type: 'transcript', segment: saved });
          }
        }
      } catch {
        // Page might be navigating or closed
      }
    };

    bot.pollTimer = setInterval(tick, 2500);
    await tick();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bot error';
    updateBotSession(botId, {
      status: 'failed',
      error: message,
      endedAt: new Date().toISOString(),
    });
    await leavePlaywrightBot(botId);
  }
}

export async function openBotLoginWindow(): Promise<void> {
  const context = await acquireSharedContext();
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  await page.goto('https://accounts.google.com', {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
}

export async function leavePlaywrightBot(botId: string): Promise<void> {
  const bot = activeBots.get(botId);
  const session = getBotSession(botId);
  if (bot) {
    bot.stopped = true;
    if (bot.pollTimer) clearInterval(bot.pollTimer);
    activeBots.delete(botId);
    updateBotSession(botId, { status: 'leaving' });
    try {
      await bot.page
        .evaluate(() => {
          const leaveBtn = document.querySelector(
            '[aria-label*="Leave call" i]'
          ) as HTMLButtonElement | null;
          if (leaveBtn) leaveBtn.click();
        })
        .catch(() => {});
      if (bot.provider) {
        await bot.provider.close().catch(() => {});
      }
      await bot.page.close().catch(() => {});
      await releaseSharedContextIfIdle();
    } catch {
      // Ignore close errors
    }
  }

  if (session) {
    const nowIso = new Date().toISOString();
    const durationSec = Math.max(
      1,
      Math.round((Date.now() - new Date(session.createdAt).getTime()) / 1000)
    );
    updateMeeting(session.meetingId, {
      status: 'completed',
      endedAt: nowIso,
      durationSec,
    });
    updateBotSession(botId, {
      status: session.status === 'failed' ? 'failed' : 'completed',
      endedAt: nowIso,
    });

    try {
      await ensureBotMeetingNotes(session.meetingId);
      if (session.autoSendReport && session.attendees.length > 0) {
        await sendMeetingReport({ botId });
      }
    } catch (err) {
      console.error(`[Bot ${botId}] Post-meeting finalize error:`, err);
    }
  }
}
