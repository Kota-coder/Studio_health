import 'server-only';
// One place that talks to the AI providers, so the rest of the app never names one. Server only:
// the keys never reach the browser. Choose with AI_PROVIDER ("anthropic" or "gemini"); without it
// the provider whose key is set is used (Anthropic first). Plain HTTPS, no SDK to keep current.

import type { AiErrorCode } from '@/ai/messages';

export { AI_ERROR_MESSAGES, type AiErrorCode } from '@/ai/messages';

export class AiError extends Error {
  constructor(public code: AiErrorCode, message?: string) { super(message ?? code); }
}

export interface AiFile { dataUrl: string } // data:<mime>;base64,<data> (an image or a PDF)
export interface AiRequest {
  system: string;
  prompt: string;
  files?: AiFile[];
  json?: boolean;       // ask for a JSON object back
  maxTokens?: number;
  fast?: boolean;       // the cheaper, quicker model: summaries, translation, drafting
}

const MAX_FILE_BYTES = 8 * 1024 * 1024; // decoded size; the providers refuse larger

export function aiProvider(): 'anthropic' | 'gemini' | null {
  const chosen = process.env.AI_PROVIDER?.toLowerCase();
  if (chosen === 'anthropic' && process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (chosen === 'gemini' && process.env.GOOGLE_GENAI_API_KEY) return 'gemini';
  if (chosen) return null; // chosen, but its key is missing
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.GOOGLE_GENAI_API_KEY) return 'gemini';
  return null;
}

const MODELS = {
  anthropic: { smart: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', fast: process.env.ANTHROPIC_FAST_MODEL || 'claude-haiku-5-5' },
  gemini: { smart: process.env.GEMINI_MODEL || 'gemini-3.5-flash', fast: process.env.GEMINI_FAST_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash' },
};

function split(file: AiFile): { mime: string; data: string } {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(file.dataUrl);
  if (!match) throw new AiError('unreadable', 'The file is not a base64 data URL.');
  if (match[2].length * 0.75 > MAX_FILE_BYTES) throw new AiError('too-large');
  return { mime: match[1], data: match[2] };
}

// Tells the person what to fix, instead of one message for every failure.
function classify(status: number, body: string): AiError {
  const text = body.toLowerCase();
  if (status === 401 || status === 403 || /api key|api_key|permission_denied|unauthenticated|authentication/.test(text)) return new AiError('bad-key', body);
  if (status === 429 || status === 529 || /quota|resource_exhausted|rate.?limit|overloaded|credit balance/.test(text)) return new AiError('quota', body);
  if (status === 404 || /not.?found|no longer available|unsupported model|not supported/.test(text)) return new AiError('model', body);
  if (status === 413 || /too large|too big|exceeds/.test(text)) return new AiError('too-large', body);
  return new AiError('failed', `${status}: ${body.slice(0, 300)}`);
}

async function callAnthropic(req: AiRequest): Promise<string> {
  const content: unknown[] = [];
  for (const file of req.files ?? []) {
    const { mime, data } = split(file);
    content.push(mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: mime, data } }
      : { type: 'image', source: { type: 'base64', media_type: mime, data } });
  }
  content.push({ type: 'text', text: req.prompt });
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: req.fast ? MODELS.anthropic.fast : MODELS.anthropic.smart,
      max_tokens: req.maxTokens ?? 2048,
      system: req.system + (req.json ? '\nReply with one JSON object and nothing else.' : ''),
      messages: [{ role: 'user', content }],
    }),
  });
  const text = await response.text();
  if (!response.ok) throw classify(response.status, text);
  const parts = (JSON.parse(text).content ?? []) as Array<{ type: string; text?: string }>;
  return parts.filter(p => p.type === 'text').map(p => p.text ?? '').join('');
}

async function callGemini(req: AiRequest): Promise<string> {
  const parts: unknown[] = (req.files ?? []).map(file => {
    const { mime, data } = split(file);
    return { inline_data: { mime_type: mime, data } };
  });
  parts.push({ text: req.prompt });
  const model = req.fast ? MODELS.gemini.fast : MODELS.gemini.smart;
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GOOGLE_GENAI_API_KEY! },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { maxOutputTokens: req.maxTokens ?? 2048, ...(req.json ? { responseMimeType: 'application/json' } : {}) },
    }),
  });
  const text = await response.text();
  if (!response.ok) throw classify(response.status, text);
  const candidate = JSON.parse(text).candidates?.[0]?.content?.parts as Array<{ text?: string }> | undefined;
  return (candidate ?? []).map(p => p.text ?? '').join('');
}

export async function generateText(req: AiRequest): Promise<string> {
  const provider = aiProvider();
  if (!provider) throw new AiError('no-key');
  try {
    return provider === 'anthropic' ? await callAnthropic(req) : await callGemini(req);
  } catch (error) {
    if (error instanceof AiError) throw error;
    throw new AiError('failed', error instanceof Error ? error.message : String(error));
  }
}

// The first JSON object in the reply (models sometimes wrap it in a code fence or a sentence).
export function parseJsonObject(text: string): Record<string, unknown> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AiError('unreadable', 'No JSON in the reply.');
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* falls through */ }
  throw new AiError('unreadable', 'The reply was not valid JSON.');
}

export async function generateJson(req: AiRequest): Promise<Record<string, unknown>> {
  return parseJsonObject(await generateText({ ...req, json: true }));
}
