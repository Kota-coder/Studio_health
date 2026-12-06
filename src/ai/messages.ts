// Safe for the browser: the failure codes the AI layer reports and what to tell the person.
export type AiErrorCode = 'no-key' | 'bad-key' | 'model' | 'quota' | 'unreadable' | 'too-large' | 'failed';

// What the person is told for each failure.
export const AI_ERROR_MESSAGES: Record<AiErrorCode, string> = {
  'no-key': 'The AI reader is not set up: the Super Admin needs to add an AI key (ANTHROPIC_API_KEY or GOOGLE_GENAI_API_KEY) to this app\'s settings. Meanwhile, type the details in.',
  'bad-key': 'The AI provider refused this app\'s key. The Super Admin needs to check the key in this app\'s settings.',
  'model': 'The AI model is no longer available. The Super Admin needs to set ANTHROPIC_MODEL (or GEMINI_MODEL) to a current model.',
  'quota': 'The AI service has used up its quota or is busy. Try again in a minute, or type the details in.',
  'unreadable': 'Nothing could be read from this. Take the picture again, flat and in good light with the whole page in view.',
  'too-large': 'This file is too large. Use a smaller picture (under 8 MB).',
  'failed': 'The AI could not process this. Try again, or type the details in.',
};
