/**
 * vocabGenerator.ts
 *
 * Gemini-powered personal lexical dictionary card generator.
 * Given any English word, phrasal verb, collocation, or idiom:
 *  - Returns canonical term, General American IPA phonetic transcription
 *  - Returns ALL major distinct meanings & grammatical forms (e.g., noun + verb senses)
 *  - Provides ONE crisp, natural C1-C2 example sentence per meaning + common collocations
 *  - Audio playback is handled by SpeakButton (Gemini 3.8 Neural US TTS)
 */
import type { CustomVocabSense } from '../data/learnerDb';
import { getGeminiApiKey } from './geminiGrader';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

const REQUEST_TIMEOUT_MS = 22_000;

export interface GeneratedVocabCard {
  term: string;
  phonetic: string;
  senses: CustomVocabSense[];
}

const VOCAB_SYSTEM_PROMPT = `You are a concise, authoritative C1-C2 General American English lexicographer (think Oxford Learner's + Economist usage guide).

WHAT YOU RECEIVE:
A JSON object with \`lexical_item\`: a word, phrasal verb, collocation, or idiomatic expression entered by an advanced English learner.

YOUR JOB:
Return a crisp, accurate dictionary entry covering EVERY major distinct grammatical form or common meaning of \`lexical_item\` (e.g., if a word functions as both a verb and a noun, or has 2 to 4 distinct C1-C2 meanings, include each distinct form/meaning as its own entry in \`senses\`; if an idiom or collocation has only 1 clear meaning, return 1 sense).

STRICT RULES:
1. \`term\`: clean canonical form of the lexical item (fix minor user typos if obvious, preserve multi-word phrases cleanly).
2. \`phonetic\`: General American English IPA in slashes (e.g., "/jiːld/", "/ˌkɒm.prəˈmaɪz/", "/teɪk ə toʊl ɒn/").
3. \`senses\`: 1 to 5 distinct senses ordered from most useful/common at C1-C2 to secondary forms/meanings:
   - \`part_of_speech\`: e.g., "verb", "noun", "adjective", "adverb", "phrasal verb", "idiom", "collocation", "phrase".
   - \`register\`: short label such as "formal / academic", "neutral", "spoken / idiomatic", or "literary".
   - \`meaning\`: 1 clear, precise, learner-friendly definition (no circular wording).
   - \`example\`: EXACTLY ONE natural, vivid, idiomatic C1-C2 sentence clearly illustrating that exact form and meaning.
   - \`collocations\`: 2 to 4 natural high-value collocations for that sense (empty array [] if not applicable).
4. Never use em dashes or en dashes anywhere in your output.
5. Return ONLY valid JSON matching the required schema.`;

const VOCAB_SCHEMA = {
  type: 'OBJECT',
  properties: {
    term: { type: 'STRING' },
    phonetic: { type: 'STRING' },
    senses: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          part_of_speech: { type: 'STRING' },
          register: { type: 'STRING' },
          meaning: { type: 'STRING' },
          example: { type: 'STRING' },
          collocations: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: ['part_of_speech', 'register', 'meaning', 'example', 'collocations'],
      },
    },
  },
  required: ['term', 'phonetic', 'senses'],
};

export async function generateLexicalEntry(lexicalItem: string): Promise<GeneratedVocabCard> {
  const cleaned = lexicalItem.trim();
  if (!cleaned) {
    throw new Error('Please enter a word, phrase, or expression first.');
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets for GitHub Pages).'
    );
  }

  let lastError = 'Could not reach Gemini API.';

  for (let i = 0; i < MODELS.length; i++) {
    const model = MODELS[i];
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 900));
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: VOCAB_SYSTEM_PROMPT }] },
          contents: [
            {
              role: 'user',
              parts: [{ text: JSON.stringify({ lexical_item: cleaned }) }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: VOCAB_SCHEMA,
          },
        }),
      });
      globalThis.clearTimeout(timer);
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `Gemini API (${model}) returned ${res.status}: ${errText.slice(0, 220)}`;
        continue;
      }
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        lastError = 'Gemini returned an empty response.';
        continue;
      }
      const parsed = JSON.parse(rawText) as GeneratedVocabCard;
      if (!parsed.term || !Array.isArray(parsed.senses) || parsed.senses.length === 0) {
        lastError = 'Gemini returned an incomplete vocabulary entry.';
        continue;
      }
      return {
        term: parsed.term.trim(),
        phonetic: (parsed.phonetic || '').trim(),
        senses: parsed.senses.map((s) => ({
          part_of_speech: (s.part_of_speech || 'expression').trim(),
          register: (s.register || 'neutral').trim(),
          meaning: (s.meaning || '').trim(),
          example: (s.example || '').trim(),
          collocations: Array.isArray(s.collocations)
            ? s.collocations.map((c) => c.trim()).filter(Boolean)
            : [],
        })),
      };
    } catch (e) {
      globalThis.clearTimeout(timer);
      const isAbort = e instanceof Error && e.name === 'AbortError';
      lastError = isAbort
        ? `Gemini API (${model}) timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`
        : String(e instanceof Error ? e.message : e);
    }
  }

  throw new Error(lastError);
}
