/**
 * speechService.ts
 *
 * Natural General American English pronunciation service powered by Chrome's
 * Web Speech Synthesis API.
 *
 * Strictly filters ONLY verified English (en-US prioritized) voices so Chrome
 * NEVER falls back to a Russian or foreign system voice, and always resolves
 * voices fresh inside speakText() after Chrome finishes loading them.
 */

let currentSpeakToken = 0;

const PREFERRED_US_PATTERNS: RegExp[] = [
  /^Google US English$/i,
  /Microsoft (Aria|Jenny|Guy|Ava|Andrew|Emma|Brian|Steffan|Christopher) Online.*Natural.*United States/i,
  /Microsoft.*Natural.*en[-_]US/i,
  /^Samantha$/i,
  /^Alex$/i,
  /^Ava$/i,
  /^Allison$/i,
  /Google.*en[-_]US/i,
];

function scoreEnglishVoice(v: SpeechSynthesisVoice): number {
  const name = (v.name || '').trim();
  const lang = (v.lang || '').replace('_', '-').toLowerCase();

  // HARD GUARD: reject any non-English voice (prevents Russian / foreign accent fallback!)
  if (!lang.startsWith('en')) return -1;
  if (/espeak|festival|compact|russian|pavel|irina/i.test(name)) return -1;

  for (let i = 0; i < PREFERRED_US_PATTERNS.length; i++) {
    if (PREFERRED_US_PATTERNS[i].test(name)) {
      return 2000 - i * 50;
    }
  }

  let score = 0;
  if (lang === 'en-us') score += 500;
  else if (lang.startsWith('en-us')) score += 450;
  else if (lang === 'en-ca') score += 260;
  else if (lang === 'en-gb') score += 120; // Only if no en-US voice exists at all
  else score += 80;

  if (/natural|neural|online|google/i.test(name)) score += 200;
  if (!v.localService) score += 100;
  // Deprioritize legacy local Windows SAPI voices when better US voices exist
  if (/microsoft (david|zira|mark|george|hazel|susan)/i.test(name)) score -= 80;

  return score;
}

export function pickBestAmericanVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const v of voices) {
    const s = scoreEnglishVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    pickBestAmericanVoice();
  };
  pickBestAmericanVoice();
}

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

/** Split long paragraphs into natural sentence chunks so Chrome never cuts off after 15s */
function chunkText(text: string): string[] {
  if (text.length <= 180) return [text];
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if ((current + ' ' + trimmed).trim().length > 200 && current) {
      chunks.push(current.trim());
      current = trimmed;
    } else {
      current = (current + ' ' + trimmed).trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [text];
}

export function stopSpeaking(): void {
  currentSpeakToken++;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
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
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    options?.onError?.();
    return false;
  }
  const clean = sanitizeForSpeech(rawText);
  if (!clean) {
    options?.onEnd?.();
    return false;
  }

  window.speechSynthesis.cancel();
  const token = ++currentSpeakToken;
  const voice = pickBestAmericanVoice();
  const chunks = chunkText(clean);
  const rate = options?.rate ?? 0.96;

  let index = 0;
  options?.onStart?.();

  const speakNext = () => {
    if (token !== currentSpeakToken) return;
    if (index >= chunks.length) {
      options?.onEnd?.();
      return;
    }
    const utt = new SpeechSynthesisUtterance(chunks[index]);
    utt.lang = 'en-US';
    if (voice && (voice.lang || '').replace('_', '-').toLowerCase().startsWith('en')) {
      utt.voice = voice;
      utt.lang = voice.lang;
    }
    utt.rate = rate;
    utt.pitch = 1.0;

    utt.onend = () => {
      if (token !== currentSpeakToken) return;
      index++;
      speakNext();
    };
    utt.onerror = () => {
      if (token !== currentSpeakToken) return;
      options?.onEnd?.();
    };
    window.speechSynthesis.speak(utt);
  };

  speakNext();
  return true;
}
