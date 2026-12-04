import crypto from 'node:crypto';
import {
  MeetingNotes,
  MeetingNotesSchema,
  RawLLMNotes,
  RawLLMNotesSchema,
  TranscriptSegment,
} from '@vinxa/shared';
import { config } from '../config.js';
import { enqueueGnaniRequest } from '../stt/gnani.js';
import { callAdaptionText } from './adaption.js';

const SYSTEM_PROMPT = `You are Vinxa, an AI meeting intelligence assistant.
Analyze the provided meeting transcript and return valid JSON matching the exact schema.

RULES:
1. Use ONLY information present in the transcript.
2. Do NOT invent decisions, participant names, or deadlines.
3. Distinguish discussion from confirmed decisions.
4. Extract action items with explicit owners when stated; use null for missing owners or deadlines.
5. Attach evidenceIds using the exact segment IDs (e.g., ["seg-uuid"]) from the transcript.
6. Identify unresolved questions raised that did not receive a clear answer.

Return ONLY a JSON object with keys:
{
  "summary": "string (2-4 sentences)",
  "discussionPoints": ["string"],
  "decisions": [{ "text": "string", "evidenceIds": ["segmentId"] }],
  "actionItems": [{ "task": "string", "owner": "string | null", "deadline": "string | null", "evidenceIds": ["segmentId"] }],
  "unresolvedQuestions": [{ "question": "string", "evidenceIds": ["segmentId"] }]
}`;

function formatTranscriptForLLM(segments: TranscriptSegment[]): string {
  return segments
    .map(
      (s) =>
        `[${s.id}] (${s.startTime.toFixed(1)}s) ${s.speakerName}: ${s.text}`
    )
    .join('\n');
}

function stripJsonFences(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

async function callGemini(prompt: string): Promise<RawLLMNotes> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `${SYSTEM_PROMPT}\n\n${prompt}` }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Gemini error ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  return RawLLMNotesSchema.parse(JSON.parse(stripJsonFences(raw)));
}

async function callOpenAICompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string
): Promise<RawLLMNotes> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`LLM error ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = data.choices?.[0]?.message?.content || '{}';
  return RawLLMNotesSchema.parse(JSON.parse(stripJsonFences(raw)));
}

/**
 * Deterministic rule-based fallback so the app works reliably even with zero LLM keys.
 */
function deterministicFallback(
  title: string,
  segments: TranscriptSegment[]
): RawLLMNotes {
  if (segments.length === 0) {
    return {
      summary: `No spoken transcript was captured for "${title}".`,
      discussionPoints: [],
      decisions: [],
      actionItems: [],
      unresolvedQuestions: [],
    };
  }

  const speakers = Array.from(new Set(segments.map((s) => s.speakerName)));
  const decisions: RawLLMNotes['decisions'] = [];
  const actionItems: RawLLMNotes['actionItems'] = [];
  const unresolvedQuestions: RawLLMNotes['unresolvedQuestions'] = [];
  const discussionPoints: string[] = [];

  const decisionRe =
    /\b(decided|agreed|let'?s go with|we will|finalize|finalized|approved|lock in|confirmed|ship on|launch on)\b/i;
  const actionRe =
    /\b(will|need to|should|action item|follow up|prepare|send|update|schedule|fix|create|deploy|review|share)\b/i;
  const deadlineRe =
    /\b(by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|next week|end of day|eod|this week)|\bby \d{1,2}(?:am|pm)\b)\b/i;

  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;

    if (decisionRe.test(text)) {
      decisions.push({ text, evidenceIds: [seg.id] });
    }

    if (actionRe.test(text) && !text.endsWith('?')) {
      let owner: string | null = null;
      for (const sp of speakers) {
        if (sp !== 'You' && new RegExp(`\\b${sp}\\b`, 'i').test(text)) {
          owner = sp;
          break;
        }
      }
      if (!owner && /\b(i will|i'll|i can|i need to)\b/i.test(text)) {
        owner = seg.speakerName;
      }
      const deadlineMatch = text.match(deadlineRe);
      actionItems.push({
        task: text,
        owner,
        deadline: deadlineMatch ? deadlineMatch[0] : null,
        evidenceIds: [seg.id],
      });
    }

    if (text.endsWith('?') || /\b(who will|not sure|tbd|open question|still need to decide)\b/i.test(text)) {
      unresolvedQuestions.push({ question: text, evidenceIds: [seg.id] });
    }

    if (discussionPoints.length < 5 && text.length > 20) {
      discussionPoints.push(`${seg.speakerName}: ${text}`);
    }
  }

  const summary = `${speakers.join(' and ')} discussed ${title} across ${segments.length} transcript segments. ${
    decisions.length > 0
      ? `${decisions.length} key decision(s) were recorded.`
      : 'Key topics were reviewed.'
  }${actionItems.length > 0 ? ` ${actionItems.length} action item(s) were identified.` : ''}`;

  return {
    summary,
    discussionPoints,
    decisions,
    actionItems,
    unresolvedQuestions,
  };
}

function validateAndEnrichNotes(
  raw: RawLLMNotes,
  segments: TranscriptSegment[]
): MeetingNotes {
  const segMap = new Map(segments.map((s) => [s.id, s]));

  const resolveEvidence = (ids: string[]) => {
    const validIds = ids.filter((id) => segMap.has(id));
    const first = validIds.length > 0 ? segMap.get(validIds[0]) : undefined;
    return {
      evidenceIds: validIds,
      timestamp: first ? first.startTime : null,
    };
  };

  const notes: MeetingNotes = {
    summary: raw.summary,
    discussionPoints: raw.discussionPoints,
    decisions: raw.decisions.map((d) => ({
      id: crypto.randomUUID(),
      text: d.text,
      ...resolveEvidence(d.evidenceIds),
    })),
    actionItems: raw.actionItems.map((a) => ({
      id: crypto.randomUUID(),
      task: a.task,
      owner: a.owner ?? null,
      deadline: a.deadline ?? null,
      completed: false,
      ...resolveEvidence(a.evidenceIds),
    })),
    unresolvedQuestions: raw.unresolvedQuestions.map((q) => ({
      id: crypto.randomUUID(),
      question: q.question,
      ...resolveEvidence(q.evidenceIds),
    })),
  };

  return MeetingNotesSchema.parse(notes);
}

async function callGnaniLLM(prompt: string): Promise<RawLLMNotes> {
  return enqueueGnaniRequest(async () => {
    const res = await fetch('https://api.vachana.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key-ID': config.gnaniApiKey,
      },
      body: JSON.stringify({
        model: config.gnaniLlmModel,
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Gnani LLM ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content || '{}';
    return RawLLMNotesSchema.parse(JSON.parse(stripJsonFences(raw)));
  });
}

async function callOllama(prompt: string): Promise<RawLLMNotes> {
  const base = config.ollamaBaseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '');
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.ollamaModel,
      think: false,
      stream: false,
      format: 'json',
      options: { temperature: 0.2 },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as {
    message?: { content?: string };
  };
  const raw = data.message?.content || '{}';
  return RawLLMNotesSchema.parse(JSON.parse(stripJsonFences(raw)));
}

export async function generateMeetingNotes(input: {
  title: string;
  agenda?: string | null;
  segments: TranscriptSegment[];
}): Promise<MeetingNotes> {
  if (input.segments.length === 0) {
    return validateAndEnrichNotes(
      deterministicFallback(input.title, []),
      input.segments
    );
  }

  const prompt = `Meeting Title: ${input.title}
${input.agenda ? `Agenda: ${input.agenda}\n` : ''}
Transcript:
${formatTranscriptForLLM(input.segments)}`;

  const mode = config.llmProvider;
  let raw: RawLLMNotes | null = null;

  const attempts: Array<{ name: string; run: () => Promise<RawLLMNotes> }> = [];
  if ((mode === 'auto' || mode === 'adaption') && config.adaptionApiKey) {
    attempts.push({
      name: 'adaption',
      run: async () => {
        const text = await callAdaptionText(prompt, SYSTEM_PROMPT);
        return RawLLMNotesSchema.parse(JSON.parse(stripJsonFences(text)));
      },
    });
  }
  if ((mode === 'auto' || mode === 'gnani') && config.gnaniApiKey) {
    attempts.push({ name: 'gnani', run: () => callGnaniLLM(prompt) });
  }
  if ((mode === 'auto' || mode === 'gemini') && config.geminiApiKey) {
    attempts.push({ name: 'gemini', run: () => callGemini(prompt) });
  }
  if ((mode === 'auto' || mode === 'openai') && config.openaiApiKey) {
    attempts.push({
      name: 'openai',
      run: () =>
        callOpenAICompatible(
          'https://api.openai.com/v1',
          config.openaiApiKey,
          config.openaiModel,
          prompt
        ),
    });
  }
  if ((mode === 'auto' || mode === 'groq') && config.groqApiKey) {
    attempts.push({
      name: 'groq',
      run: () =>
        callOpenAICompatible(
          'https://api.groq.com/openai/v1',
          config.groqApiKey,
          config.groqModel,
          prompt
        ),
    });
  }
  if ((mode === 'auto' || mode === 'ollama') && config.ollamaBaseUrl) {
    attempts.push({ name: 'ollama', run: () => callOllama(prompt) });
  }

  for (const attempt of attempts) {
    try {
      raw = await attempt.run();
      break;
    } catch (err) {
      console.warn(`LLM provider ${attempt.name} failed, trying next:`, err);
    }
  }

  if (!raw) {
    raw = deterministicFallback(input.title, input.segments);
  }

  return validateAndEnrichNotes(raw, input.segments);
}
