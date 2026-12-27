/**
 * speechService.ts
 *
 * Natural General American English audio service (NO offline browser Web Speech fallback):
 *  1. Instant in-memory audio cache for zero-delay replay
 *  2. Real human-recorded US English dictionary MP3 (dictionaryapi.dev) for single words
 *  3. Gemini 3.8 Neural TTS (`gemini-3.8-flash-lite-tts` -> `gemini-3.8-flash-tts`,
 *     voice `Kore` — natural General American English) for phrases & full sentences
 */
import { getGeminiApiKey } from './geminiGrader';

let currentToken = 0;
let activeAudio: HTMLAudioElement | null = null;
const audioUrlCache = new Map<string, string>();

const TTS_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-3.1-flash-tts-preview',
] as const;

/** Clean markdown, blanks, brackets, and learner shorthand before reading aloud */
export function sanitizeForSpeech(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/_{2,}/g, ' ')
    .replace(/\bsth\b/gi, 'something')
    .replace(/\bsb\b/gi, 'someone')
    .replace(/\s*\/\s*/g, ', or ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stopSpeaking(): void {
  currentToken++;
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudio = null;
  }
}

/** Convert base64 encoded audio (WAV/MP3) into a fast Blob ObjectURL (avoids data: URI limits on long answers) */
function base64ToBlobUrl(base64Data: string, mimeType: string): string {
  const bin = atob(base64Data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

/** Convert base64 raw 16-bit PCM (24kHz mono) from Gemini TTS into a playable WAV Blob URL */
function pcmBase64ToWavUrl(base64Pcm: string, sampleRate = 24000): string {
  const bin = atob(base64Pcm);
  const pcmLen = bin.length;
  const buffer = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmLen, true);

  const outBytes = new Uint8Array(buffer, 44);
  for (let i = 0; i < pcmLen; i++) outBytes[i] = bin.charCodeAt(i);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

/** Tier 1: Real human-recorded US dictionary MP3 for single words */
async function tryDictionaryUsAudio(word: string): Promise<string | null> {
  if (!/^[a-zA-Z'-]{2,30}$/.test(word)) return null;
  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data)) return null;
    for (const entry of data) {
      for (const ph of entry.phonetics || []) {
        if (typeof ph.audio === 'string' && /-us\.mp3$/i.test(ph.audio)) {
          return ph.audio;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Tier 2: Gemini 3.8 Neural General American English TTS */
async function tryGeminiNeuralTts(text: string): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  for (const model of TTS_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text,
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Kore' },
              },
            },
          },
        }),
      });
      if (!res.ok) continue;
      const json = await res.json();
      const inline = json?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) continue;
      const mime = String(inline.mimeType || '');
      if (mime.includes('audio/wav') || mime.includes('audio/mp3') || mime.includes('audio/mpeg')) {
        return base64ToBlobUrl(inline.data, mime);
      }
      const rateMatch = mime.match(/rate=(\d+)/);
      const rate = rateMatch ? Number(rateMatch[1]) : 24000;
      return pcmBase64ToWavUrl(inline.data, rate);
    } catch {
      continue;
    }
  }
  return null;
}

function playAudioUrl(url: string, token: number, rate: number, onEnd?: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    if (token !== currentToken) {
      resolve(false);
      return;
    }
    const audio = new Audio(url);
    audio.playbackRate = Math.max(0.75, Math.min(1.25, rate));
    activeAudio = audio;
    audio.onended = () => {
      if (activeAudio === audio) activeAudio = null;
      if (token === currentToken) onEnd?.();
      resolve(true);
    };
    audio.onerror = () => {
      if (activeAudio === audio) activeAudio = null;
      resolve(false);
    };
    audio.play().catch(() => {
      if (activeAudio === audio) activeAudio = null;
      resolve(false);
    });
  });
}

export function speakText(
  rawText: string,
  options?: {
    rate?: number;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  const clean = sanitizeForSpeech(rawText);
  if (!clean) {
    options?.onEnd?.();
    return false;
  }

  stopSpeaking();
  const token = ++currentToken;
  const rate = options?.rate ?? 0.98;
  const cacheKey = clean.toLowerCase();

  options?.onStart?.();

  (async () => {
    // 1. Instant cached audio replay
    const cached = audioUrlCache.get(cacheKey);
    if (cached) {
      const ok = await playAudioUrl(cached, token, rate, options?.onEnd);
      if (ok || token !== currentToken) return;
    }

    // 2. Single word -> real human US dictionary MP3
    const dictUrl = await tryDictionaryUsAudio(clean);
    if (token !== currentToken) return;
    if (dictUrl) {
      audioUrlCache.set(cacheKey, dictUrl);
      const ok = await playAudioUrl(dictUrl, token, rate, options?.onEnd);
      if (ok || token !== currentToken) return;
    }

    // 3. Phrase / full sentence -> Gemini 3.8 Neural American TTS
    const geminiUrl = await tryGeminiNeuralTts(clean);
    if (token !== currentToken) return;
    if (geminiUrl) {
      audioUrlCache.set(cacheKey, geminiUrl);
      const ok = await playAudioUrl(geminiUrl, token, rate, options?.onEnd);
      if (ok || token !== currentToken) return;
    }

    // No broken offline Web Speech fallback — cleanly reset playing state
    if (token === currentToken) {
      options?.onError?.();
      options?.onEnd?.();
    }
  })();

  return true;
}

/**
 * Generates (or returns cached) playable Blob/MP3 URL for a full script or part
 * using Gemini 3.8 Neural American TTS so learners can replay, save, or download it.
 */
export async function generateTtsAudioUrl(rawText: string): Promise<string | null> {
  const clean = sanitizeForSpeech(rawText);
  if (!clean) return null;
  const cacheKey = clean.toLowerCase();
  const cached = audioUrlCache.get(cacheKey);
  if (cached) return cached;

  const dictUrl = await tryDictionaryUsAudio(clean);
  if (dictUrl) {
    audioUrlCache.set(cacheKey, dictUrl);
    return dictUrl;
  }

  const geminiUrl = await tryGeminiNeuralTts(clean);
  if (geminiUrl) {
    audioUrlCache.set(cacheKey, geminiUrl);
    return geminiUrl;
  }
  return null;
}

/** Downloads a generated TTS audio URL as a `.wav` file */
export async function downloadTtsAudio(rawText: string, filenameBase: string): Promise<boolean> {
  const url = await generateTtsAudioUrl(rawText);
  if (!url) return false;
  const safeName = filenameBase.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'speaking_audio';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.wav`;
  a.click();
  return true;
}
