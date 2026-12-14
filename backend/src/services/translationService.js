import { TRANSLATION_API_KEY, TRANSLATION_URL } from '../config.js';
import { HttpError } from '../lib/errors.js';

export async function translateEventContent(text, targetLanguage) {
  if (!TRANSLATION_URL) {
    throw new HttpError(503, 'TRANSLATION_UNAVAILABLE', 'Translation is not configured. The original event content is still available.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(TRANSLATION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        q: text,
        source: 'auto',
        target: targetLanguage,
        format: 'text',
        ...(TRANSLATION_API_KEY ? { api_key: TRANSLATION_API_KEY } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new HttpError(502, 'TRANSLATION_FAILED', 'Translation could not be completed. The original event content is still available.');
    }
    const body = await response.json();
    const translatedText = typeof body.translatedText === 'string' ? body.translatedText : null;
    if (!translatedText) {
      throw new HttpError(502, 'TRANSLATION_FAILED', 'Translation could not be completed. The original event content is still available.');
    }
    return translatedText;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'TRANSLATION_FAILED', 'Translation could not be completed. The original event content is still available.');
  } finally {
    clearTimeout(timeout);
  }
}
