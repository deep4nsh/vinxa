import { QAResponse } from '@vinxa/shared';
import { config } from '../config.js';
import { searchAllSegments } from '../db.js';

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

  try {
    if (
      (config.llmProvider === 'auto' || config.llmProvider === 'gemini') &&
      config.geminiApiKey
    ) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        answer = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      }
    } else if (
      (config.llmProvider === 'auto' || config.llmProvider === 'openai') &&
      config.openaiApiKey
    ) {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: config.openaiModel,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        answer = data.choices?.[0]?.message?.content?.trim() || null;
      }
    } else if (
      (config.llmProvider === 'auto' || config.llmProvider === 'groq') &&
      config.groqApiKey
    ) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.groqApiKey}`,
        },
        body: JSON.stringify({
          model: config.groqModel,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        answer = data.choices?.[0]?.message?.content?.trim() || null;
      }
    } else if (
      (config.llmProvider === 'auto' || config.llmProvider === 'ollama') &&
      config.ollamaBaseUrl
    ) {
      const res = await fetch(
        `${config.ollamaBaseUrl.replace(/\/$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: config.ollamaModel,
            temperature: 0.2,
            messages: [{ role: 'user', content: prompt }],
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        answer = data.choices?.[0]?.message?.content?.trim() || null;
      }
    }
  } catch (err) {
    console.error('Q&A LLM failed, using excerpt summary fallback:', err);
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
