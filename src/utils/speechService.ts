/**
 * speechService.ts
 *
 * Reliable, natural General American English pronunciation engine that replaces
 * flaky Windows/Chrome Web Speech synthesis:
 *
 *   1. Instant Audio Cache (every fetched/generated clip is cached in memory for zero-delay replay)
 *   2. Real Human US Audio (dictionaryapi.dev) for single English vocabulary words (free, zero accent bugs)
 *   3. Gemini Neural TTS (`gemini-2.5-flash-preview-tts`, voice `Kore` — crisp General American English)
 *      for multi-word phrases, collocations, and full example/model sentences, converting 24kHz PCM -> WAV
 *   4. Strict en-US Web Speech fallback ONLY if offline or API unavailable (never selects non-English!)
 */
import { getGeminiApiKey } from './geminiGrader';

let currentToken = 0;
let activeAudio: HTMLAudioElement | null = null;
const audioUrlCache = new Map<string, string>(); // normalized text -> blob/mp3 URL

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
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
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
    const audios: string[] = [];
    for (const entry of data) {
      for (const ph of entry.phonetics || []) {
        if (typeof ph.audio === 'string' && ph.audio.startsWith('http')) {
          audios.push(ph.audio);
        }
      }
    }
    const usClip = audios.find((u) => /-us\.mp3$/i.test(u));
    return usClip ?? null;
  } catch {
    return null;
  }
}

/** Tier 2: Gemini Neural American English TTS (studio-grade natural voice, cached in memory) */
async function tryGeminiNeuralTts(text: string): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const model = 'gemini-2.5-flash-preview-tts';
  const k = encodeURIComponent(apiKey);
  const endpoints = apiKey.startsWith('AQ.')
    ? [
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${k}`,
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${k}`,
      ]
    : [
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${k}`,
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${k}`,
      ];

  for (const url of endpoints) {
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
                  text: `Read the following English naturally and clearly in a General American accent. Output audio only:\n\n${text}`,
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
        return `data:${mime};base64,${inline.data}`;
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

/** Tier 3 (offline fallback only): Strictly verified en-US browser SpeechSynthesis */
function speakBrowserFallback(
  text: string,
  token: number,
  rate: number,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  const voices = window.speechSynthesis.getVoices();
  const usVoice =
    voices.find((v) => v.name === 'Google US English') ||
    voices.find((v) => /natural|online/i.test(v.name) && /^en[-_]us/i.test(v.lang)) ||
    voices.find((v) => /^en[-_]us$/i.test(v.lang)) ||
    null;

  const utt = new SpeechSynthesisUtterance(text);
  utt.lang = 'en-US';
  if (usVoice) utt.voice = usVoice;
  utt.rate = rate;
  utt.onend = () => {
    if (token === currentToken) onEnd?.();
  };
  utt.onerror = () => {
    if (token === currentToken) onEnd?.();
  };
  window.speechSynthesis.speak(utt);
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
    // 1. Cached audio clip (instant replay)
    const cached = audioUrlCache.get(cacheKey);
    if (cached) {
      const ok = await playAudioUrl(cached, token, rate, options?.onEnd);
      if (ok || token !== currentToken) return;
    }

    // 2. Single word -> try real human US dictionary audio first (instant & free)
    const dictUrl = await tryDictionaryUsAudio(clean);
    if (token !== currentToken) return;
    if (dictUrl) {
      audioUrlCache.set(cacheKey, dictUrl);
      const ok = await playAudioUrl(dictUrl, token, rate, options?.onEnd);
      if (ok || token !== currentToken) return;
    }

    // 3. Phrase / full sentence -> Gemini Neural General American English TTS
    const geminiUrl = await tryGeminiNeuralTts(clean);
    if (token !== currentToken) return;
    if (geminiUrl) {
      audioUrlCache.set(cacheKey, geminiUrl);
      const ok = await playAudioUrl(geminiUrl, token, rate, options?.onEnd);
      if (ok || token !== currentToken) return;
    }

    // 4. Strictly-filtered en-US browser fallback if offline
    if (token === currentToken) {
      speakBrowserFallback(clean, token, rate, options?.onEnd);
    }
  })();

  return true;
}
