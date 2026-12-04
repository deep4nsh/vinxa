import { QAResponse } from '@vinxa/shared';
import { config } from '../config.js';
import { searchAllSegments } from '../db.js';
import { enqueueGnaniRequest } from '../stt/gnani.js';
import { callAdaptionText } from './adaption.js';

export async function answerMeetingQuestion(question: string): Promise<QAResponse> {
  const hits = searchAllSegments(question, 12);

  if (hits.length === 0) {
    return {
      answer:
        'No confirmed answer was found across your recorded meetings for that question.',
      citations: [],
    };
  }

  const context = hits
    .map(
      (h, idx) =>
        `[${idx + 1}] Meeting: "${h.meetingTitle}" | ${h.speakerName} at ${h.timestamp.toFixed(1)}s: "${h.text}"`
    )
    .join('\n');

  const prompt = `You are Vinxa, an AI meeting intelligence assistant.
Answer the user's question using ONLY the transcript excerpts below. Cite sources like [1], [2]. If the excerpts don't answer the question, state clearly that no confirmed answer was found.

Question: ${question}

Excerpts:
${context}`;

  let answer: string | null = null;
  const mode = config.llmProvider;

  const tryOpenAICompat = async (baseUrl: string, apiKey: string, model: string) => {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  };

  const attempts: Array<() => Promise<string | null>> = [];
  if ((mode === 'auto' || mode === 'adaption') && config.adaptionApiKey) {
    attempts.push(async () => {
      const text = await callAdaptionText(prompt);
      return text || null;
    });
  }
  if ((mode === 'auto' || mode === 'gnani') && config.gnaniApiKey) {
    attempts.push(() =>
      enqueueGnaniRequest(async () => {
        const res = await fetch('https://api.vachana.ai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key-ID': config.gnaniApiKey,
          },
          body: JSON.stringify({
            model: config.gnaniLlmModel,
            temperature: 0.2,
            messages: [{ role: 'user', content: prompt }],
          }),
        });
        if (!res.ok) throw new Error(`Gnani LLM ${res.status}`);
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        return data.choices?.[0]?.message?.content?.trim() || null;
      })
    );
  }
  if ((mode === 'auto' || mode === 'gemini') && config.geminiApiKey) {
    attempts.push(async () => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}`);
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    });
  }
  if ((mode === 'auto' || mode === 'openai') && config.openaiApiKey) {
    attempts.push(() =>
      tryOpenAICompat('https://api.openai.com/v1', config.openaiApiKey, config.openaiModel)
    );
  }
  if ((mode === 'auto' || mode === 'groq') && config.groqApiKey) {
    attempts.push(() =>
      tryOpenAICompat('https://api.groq.com/openai/v1', config.groqApiKey, config.groqModel)
    );
  }
  if ((mode === 'auto' || mode === 'ollama') && config.ollamaBaseUrl) {
    attempts.push(async () => {
      const base = config.ollamaBaseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '');
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.ollamaModel,
          think: false,
          stream: false,
          options: { temperature: 0.2 },
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`Ollama ${res.status}`);
      const data = (await res.json()) as { message?: { content?: string } };
      return data.message?.content?.trim() || null;
    });
  }

  for (const run of attempts) {
    try {
      answer = await run();
      if (answer) break;
    } catch {
      // Try next provider
    }
  }

  if (!answer) {
    const top = hits.slice(0, 3);
    answer = `Based on your past meetings, here are the most relevant statements:\n${top
      .map(
        (h) =>
          `• In "${h.meetingTitle}" (${h.timestamp.toFixed(0)}s), ${h.speakerName} said: "${h.text}"`
      )
      .join('\n')}`;
  }

  return {
    answer,
    citations: hits.slice(0, 5),
  };
}
