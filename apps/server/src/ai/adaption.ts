import { config } from '../config.js';

export async function callAdaptionText(
  prompt: string,
  systemPrompt?: string
): Promise<string> {
  if (!config.adaptionApiKey) {
    throw new Error('ADAPTION_API_KEY not configured');
  }

  const base = config.adaptionBaseUrl.replace(/\/$/, '');
  const fullInput = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;

  const res = await fetch(`${base}/responses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.adaptionApiKey}`,
    },
    body: JSON.stringify({
      model: config.adaptionModel,
      input: fullInput,
    }),
  });

  if (!res.ok) {
    throw new Error(`Adaption API ${res.status}: ${await res.text()}`);
  }

  const data = (await res.json()) as {
    output_text?: string;
    output?: Array<{
      content?: Array<{ text?: string }>;
    }>;
    choices?: Array<{ message?: { content?: string } }>;
  };

  const text =
    data.output_text ||
    data.output?.[0]?.content?.map((c) => c.text || '').join('') ||
    data.choices?.[0]?.message?.content ||
    '';

  return text.trim();
}
