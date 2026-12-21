/**
 * geminiGrader.ts
 *
 * Batched client-side Gemini API grader for Speaking `context_transfer` and `speaking_prompt`.
 * Uses `import.meta.env.VITE_GEMINI_API_KEY` (loaded from local `.env` in dev and
 * GitHub Actions Secrets in production — no key input box needed on the website).
 *
 * Supports both Vertex AI Express keys (`AQ....`) and Google AI Studio keys (`AIza...`),
 * using current `gemini-2.5-flash` with `gemini-2.5-flash-lite` fallback (no deprecated 2.0).
 */
import type { SpeakingAiFeedback } from '../types/speaking';
import { isTranscriptMissing } from './speakingLocalGrader';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

const REQUEST_TIMEOUT_MS = 22_000;

export function getGeminiApiKey(): string {
  const envKey = (import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim();
  if (envKey) return envKey;
  try {
    return localStorage.getItem('mandy_gemini_api_key')?.trim() ?? '';
  } catch {
    return '';
  }
}

function makeMissingResult(itemId: string): SpeakingAiFeedback {
  return {
    item_id: itemId,
    status: 'missing',
    verdict: 'You forgot to record this question.',
    grammar_fixes: [],
    native_upgrades: [],
    target_check: {
      used: [],
      missed: [],
      how_to_fit_it: '',
    },
    cue_points_missed: [],
  };
}

const CONTEXT_TRANSFER_SYSTEM_PROMPT = `You are a sharp, no-frills General American English speaking coach evaluating a batch of spoken IELTS Context Transfer responses.

THE USER'S GOAL:
Speak natural, idiomatic General American English that sounds indistinguishable from a native speaker, expressing their own real ideas freely without memorizing scripts.

WHAT YOU RECEIVE:
A JSON object containing an array of \`items\`. Each item has:
- \`item_id\`: string
- \`target_frame\`: the grammatical or lexical frame the user was asked to reuse
- \`question\`: the transfer prompt the user answered
- \`user_transcript\`: raw speech-to-text transcript of what the user said

GRADING RULES:
1. NO SCORES OR BAND NUMBERS. Keep every comment direct, concise, and practical.
2. NEVER POLICE MEMORIZATION OR CREATIVITY. If the user's English sounds natural and directly answers the question, it works.
3. SEPARATE LANGUAGE QUALITY FROM TARGET STRUCTURE USAGE:
   - First judge whether the answer is grammatically accurate, natural, and answers the question.
   - Second judge whether the user used \`target_frame\` (accept natural tense, pronoun, singular/plural, or slight structural adaptations of the frame).
   - Choose \`status\` strictly from these 4 values:
     - "missing": transcript is empty, cut off mid-thought with no usable clause, or unintelligible nonsense. Set verdict to "You forgot to record this question." (or explain briefly if cut off/unintelligible).
     - "natural": answer is natural and grammatically clean AND used \`target_frame\`.
     - "works_missing_target": answer is natural and grammatically clean, BUT did not use \`target_frame\`. Say clearly in \`verdict\` that the answer works naturally, they just missed the target structure.
     - "needs_polish": answer has at least one real grammar error OR phrasing that sounds noticeably unnatural/translated (whether or not \`target_frame\` was used).
4. BE LENIENT ON SPEECH-TO-TEXT ARTIFACTS:
   - Ignore missing punctuation, capitalization, harmless filler words ("um", "uh"), or obvious single-word voice-recognition typos when the spoken grammar is clearly intact.
   - DO flag real grammatical errors: missing or wrong articles ("article"), wrong verb tense ("tense"), wrong preposition ("preposition"), subject-verb or singular/plural errors ("agreement"), unnatural syntax ("word_order"), or wrong lexical collocation ("word_choice").
5. NATIVE UPGRADES (NO CHEESY IDIOMS):
   - Only populate \`native_upgrades\` when a phrase genuinely sounds stiff, textbook, translated, or clunky to a native American speaker.
   - Suggest clean, everyday idiomatic American English (never forced IELTS idioms or clichés).
   - If the phrasing already sounds native, return \`native_upgrades: []\`.
6. PERSONALIZE \`how_to_fit_it\`:
   - If \`target_frame\` was missed, write ONE short sentence showing how to weave \`target_frame\` naturally into the user's OWN idea from \`user_transcript\`.
   - If \`target_frame\` was used, set \`how_to_fit_it\` to "".
7. KEEP IT TIGHT:
   - \`verdict\`: 1 crisp sentence (max 25 words).
   - \`grammar_fixes\`: max 3 items (empty array [] if none).
   - \`native_upgrades\`: max 2 items (empty array [] if none).
   - Never use em dashes or en dashes anywhere in your output.

Return ONLY valid JSON matching the required schema, with one result object per input item in the exact same order.`;

const SPEAKING_PROMPT_SYSTEM_PROMPT = `You are a sharp, no-frills General American English speaking coach evaluating IELTS Speaking Part 1 or Part 2 spoken responses.

THE USER'S GOAL:
Speak natural, idiomatic General American English that sounds indistinguishable from a native speaker. The user does NOT memorize model answers word-for-word; they frequently change examples, details, and phrasing on the fly and want honest feedback on whether their adapted version sounds natural and grammatically clean.

WHAT YOU RECEIVE:
A JSON object with:
- \`part\`: "Speaking Part 1" or "Speaking Part 2"
- \`items\`: array of recorded responses, each containing:
  - \`item_id\`: string
  - \`question\`: the speaking question or cue-card prompt
  - \`cue_points\`: array of required Part 2 bullet points (empty [] for Part 1)
  - \`target_phrases\`: array of useful phrases from the study unit
  - \`model_answer\`: reference answer (for tone/context only, NOT a script to copy)
  - \`user_transcript\`: raw speech-to-text transcript of what the user said

GRADING RULES:
1. NO SCORES, NO BAND NUMBERS, NO FILLER PRAISE. Be direct, specific, and practical.
2. NEVER PENALIZE DEVIATING FROM \`model_answer\`. If the user changed the story, examples, or wording and it sounds genuinely native, praise what worked and move on.
3. CHOOSE \`status\` STRICTLY FROM THESE 4 VALUES:
   - "missing": empty, cut off before answering, or unintelligible nonsense.
   - "natural": grammatically clean, sounds natural/idiomatic to a native American speaker, answers the prompt (and covers all \`cue_points\` for Part 2), and uses at least one target phrase naturally (for Part 1) or at least 3 target phrases (for Part 2).
   - "works_missing_target": grammatically clean and genuinely natural English, BUT missed all target phrases (Part 1) or missed most target phrases / a Part 2 cue point. State clearly in \`verdict\` that the English itself works great, then note what was missed.
   - "needs_polish": has real grammar errors (articles, tenses, prepositions, agreement, syntax, collocations) OR phrasing that sounds noticeably textbook/non-native.
4. IGNORE HARMLESS VOICE-TRANSCRIPTION NOISE:
   - Do not flag missing punctuation, capitalization, minor self-corrections, or natural spoken fillers.
   - DO catch genuine grammar errors (\`article\`, \`tense\`, \`preposition\`, \`agreement\`, \`word_order\`, \`word_choice\`, \`clause_structure\`).
5. NATIVE PHRASING UPGRADES:
   - Only add \`native_upgrades\` where a native American speaker would phrase an idea more smoothly or idiomatically.
   - Keep suggestions grounded in everyday educated American speech. Never suggest forced, flashy, or cliché idioms.
   - If the response already sounds native, return \`native_upgrades: []\`.
6. TARGET PHRASES & PART 2 CUE POINTS:
   - List which \`target_phrases\` appeared (count natural inflections and tense/pronoun changes as used).
   - In \`how_to_fit_it\`, if useful target phrases were missed, give ONE quick example showing how to slip 1 or 2 of them into the user's OWN answer (not the model answer). Leave "" if target phrase usage was already strong.
   - For Part 2, list any \`cue_points\` that the user forgot to address in \`cue_points_missed\` (leave [] for Part 1 or when all bullets were covered).
7. KEEP OUTPUT COMPACT:
   - \`verdict\`: 1 to 2 crisp sentences (max 35 words).
   - \`grammar_fixes\`: max 4 items for Part 1, max 6 items for Part 2 (empty [] if clean).
   - \`native_upgrades\`: max 2 items for Part 1, max 4 items for Part 2 (empty [] if clean).
   - Never use em dashes or en dashes anywhere in your output.

Return ONLY valid JSON matching the required schema, with one result object per input item in the exact same order.`;

const CONTEXT_TRANSFER_SCHEMA = {
  type: 'OBJECT',
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          item_id: { type: 'STRING' },
          status: {
            type: 'STRING',
            enum: ['natural', 'works_missing_target', 'needs_polish', 'missing'],
          },
          verdict: { type: 'STRING' },
          grammar_fixes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                type: {
                  type: 'STRING',
                  enum: [
                    'article',
                    'tense',
                    'preposition',
                    'agreement',
                    'word_order',
                    'word_choice',
                    'clause_structure',
                  ],
                },
                you_said: { type: 'STRING' },
                fix: { type: 'STRING' },
                note: { type: 'STRING' },
              },
              required: ['type', 'you_said', 'fix', 'note'],
            },
          },
          native_upgrades: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                you_said: { type: 'STRING' },
                more_natural: { type: 'STRING' },
                why: { type: 'STRING' },
              },
              required: ['you_said', 'more_natural', 'why'],
            },
          },
          target_check: {
            type: 'OBJECT',
            properties: {
              used: { type: 'BOOLEAN' },
              how_to_fit_it: { type: 'STRING' },
            },
            required: ['used', 'how_to_fit_it'],
          },
        },
        required: [
          'item_id',
          'status',
          'verdict',
          'grammar_fixes',
          'native_upgrades',
          'target_check',
        ],
      },
    },
  },
  required: ['results'],
};

const SPEAKING_PROMPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          item_id: { type: 'STRING' },
          status: {
            type: 'STRING',
            enum: ['natural', 'works_missing_target', 'needs_polish', 'missing'],
          },
          verdict: { type: 'STRING' },
          grammar_fixes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                type: {
                  type: 'STRING',
                  enum: [
                    'article',
                    'tense',
                    'preposition',
                    'agreement',
                    'word_order',
                    'word_choice',
                    'clause_structure',
                  ],
                },
                you_said: { type: 'STRING' },
                fix: { type: 'STRING' },
                note: { type: 'STRING' },
              },
              required: ['type', 'you_said', 'fix', 'note'],
            },
          },
          native_upgrades: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                you_said: { type: 'STRING' },
                more_natural: { type: 'STRING' },
                why: { type: 'STRING' },
              },
              required: ['you_said', 'more_natural', 'why'],
            },
          },
          target_check: {
            type: 'OBJECT',
            properties: {
              used: { type: 'ARRAY', items: { type: 'STRING' } },
              missed: { type: 'ARRAY', items: { type: 'STRING' } },
              how_to_fit_it: { type: 'STRING' },
            },
            required: ['used', 'missed', 'how_to_fit_it'],
          },
          cue_points_missed: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: [
          'item_id',
          'status',
          'verdict',
          'grammar_fixes',
          'native_upgrades',
          'target_check',
          'cue_points_missed',
        ],
      },
    },
  },
  required: ['results'],
};

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  payload: unknown,
  responseSchema: unknown
): Promise<SpeakingAiFeedback[]> {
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
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(payload) }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema,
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
      const parsed = JSON.parse(rawText);
      return (parsed.results || []) as SpeakingAiFeedback[];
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

export interface ContextTransferInput {
  item_id: string;
  target_frame: string;
  question: string;
  user_transcript: string;
}

export async function gradeContextTransferBatch(
  items: ContextTransferInput[]
): Promise<SpeakingAiFeedback[]> {
  const localMap = new Map<string, SpeakingAiFeedback>();
  const toSend: ContextTransferInput[] = [];

  for (const item of items) {
    if (isTranscriptMissing(item.user_transcript)) {
      localMap.set(item.item_id, makeMissingResult(item.item_id));
    } else {
      toSend.push(item);
    }
  }

  if (toSend.length > 0) {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      throw new Error(
        'Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets for GitHub Pages).'
      );
    }
    const aiResults = await callGemini(
      apiKey,
      CONTEXT_TRANSFER_SYSTEM_PROMPT,
      { exercise_type: 'context_transfer', items: toSend },
      CONTEXT_TRANSFER_SCHEMA
    );
    for (const r of aiResults) localMap.set(r.item_id, r);
  }

  return items.map((it) => localMap.get(it.item_id) ?? makeMissingResult(it.item_id));
}

export interface SpeakingPromptInput {
  item_id: string;
  question: string;
  cue_points: string[];
  target_phrases: string[];
  model_answer: string;
  user_transcript: string;
}

export async function gradeSpeakingPromptBatch(
  part: 'Speaking Part 1' | 'Speaking Part 2',
  items: SpeakingPromptInput[]
): Promise<SpeakingAiFeedback[]> {
  const localMap = new Map<string, SpeakingAiFeedback>();
  const toSend: SpeakingPromptInput[] = [];

  for (const item of items) {
    if (isTranscriptMissing(item.user_transcript)) {
      localMap.set(item.item_id, makeMissingResult(item.item_id));
    } else {
      toSend.push(item);
    }
  }

  if (toSend.length > 0) {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      throw new Error(
        'Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets for GitHub Pages).'
      );
    }
    const aiResults = await callGemini(
      apiKey,
      SPEAKING_PROMPT_SYSTEM_PROMPT,
      { exercise_type: 'speaking_prompt', part, items: toSend },
      SPEAKING_PROMPT_SCHEMA
    );
    for (const r of aiResults) localMap.set(r.item_id, r);
  }

  return items.map((it) => localMap.get(it.item_id) ?? makeMissingResult(it.item_id));
}
