/**
 * speakingStudyPipeline.ts
 *
 * Streamlined 2-Call Speaking Self-Study Pipeline (Parts 1, 2, 3):
 *  - Call 1 (`runSpeakingPrepare`):
 *      1) Conservative cleanup of the student's polished answer (preserves voice & fillers)
 *      2) Reviews ALL student-chosen vocab & structures; flags/fixes any broken structures
 *      3) Part Divider:
 *         - Part 2: ALWAYS splits into 3-5 logical parts (target 4 parts, ~60-80 words each)
 *         - Part 1 & Part 3: ALWAYS stays 1 undivided part
 *      4) Suggests 4-6 high-value vocab/structures from the student's own answer for 1-tap picking
 *  - Call 2 (`runSpeakingStudyGenerator`):
 *      1 single token-saving call that returns:
 *      - Language cards (with `best_contexts` + example from their own answer + context examples)
 *      - Meaning Matching pairs
 *      - Per-part exercises (Drag & Drop, Missing Word, Grammar/Structure Cloze)
 *      - Real-world Context Transfer scenarios
 */
import { getGeminiApiKey } from './geminiGrader';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

const REQUEST_TIMEOUT_MS = 38_000;

async function callSpeakingStudyGemini<T>(
  systemPrompt: string,
  userPayload: unknown,
  responseSchema: unknown
): Promise<T> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets).');
  }

  let lastError = 'Could not reach Gemini API.';

  for (let i = 0; i < MODELS.length; i++) {
    const model = MODELS[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 800));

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
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(userPayload) }] }],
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
      return JSON.parse(rawText) as T;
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

/* =========================================================================
   CALL 1: PREPARE (CONSERVATIVE CLEANUP + STRUCTURE REVIEW + PART 2 DIVIDER)
   ========================================================================= */
export type SpeakingPartMode = 'part1' | 'part2' | 'part3';

export interface SpeakingPrepEdit {
  original: string;
  corrected: string;
  reason: string;
}

export interface TargetReviewItem {
  original: string;
  fixed: string;
  changed: boolean;
  reason: string;
}

export interface PreparedSpeakingPart {
  part_id: number;
  cue_title: string;
  word_count: number;
  text: string;
}

export interface SpeakingPrepareResult {
  cleaned_text: string;
  had_text_fixes: boolean;
  text_edits: SpeakingPrepEdit[];
  had_target_fixes: boolean;
  target_reviews: TargetReviewItem[];
  parts: PreparedSpeakingPart[];
  suggested_targets: string[];
}

const PREPARE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    cleaned_text: { type: 'STRING' },
    had_text_fixes: { type: 'BOOLEAN' },
    text_edits: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          original: { type: 'STRING' },
          corrected: { type: 'STRING' },
          reason: { type: 'STRING' },
        },
        required: ['original', 'corrected', 'reason'],
      },
    },
    had_target_fixes: { type: 'BOOLEAN' },
    target_reviews: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          original: { type: 'STRING' },
          fixed: { type: 'STRING' },
          changed: { type: 'BOOLEAN' },
          reason: { type: 'STRING' },
        },
        required: ['original', 'fixed', 'changed', 'reason'],
      },
    },
    parts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          part_id: { type: 'INTEGER' },
          cue_title: { type: 'STRING' },
          word_count: { type: 'INTEGER' },
          text: { type: 'STRING' },
        },
        required: ['part_id', 'cue_title', 'word_count', 'text'],
      },
    },
    suggested_targets: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: [
    'cleaned_text',
    'had_text_fixes',
    'text_edits',
    'had_target_fixes',
    'target_reviews',
    'parts',
    'suggested_targets',
  ],
};

export async function runSpeakingPrepare(params: {
  part: SpeakingPartMode;
  promptTitle: string;
  rawAnswer: string;
  selectedTargets: string[];
}): Promise<SpeakingPrepareResult> {
  const divideRule =
    params.part === 'part2'
      ? `PART 2 DIVIDER (MANDATORY): Split \`cleaned_text\` into 3 to 5 logical parts (target 4 parts, ~60-80 words each). Never split mid-sentence. Concatenating all \`parts[].text\` must preserve 100% of \`cleaned_text\` verbatim. Give each part a short 3-6 word \`cue_title\`.`
      : `PART 1 / PART 3 (DO NOT DIVIDE): Return exactly 1 part in \`parts\` containing the entire \`cleaned_text\` verbatim, with a short 3-6 word \`cue_title\`.`;

  const systemPrompt = `You are a conservative IELTS Speaking editor and study-package preparer.

TASKS:
1. CONSERVATIVE CLEANUP:
   - Fix ONLY objective mechanical errors in \`raw_answer\`: spelling, punctuation, broken grammar/tense/verb form, missing obligatory articles/prepositions, and broken sentence structures.
   - Preserve the speaker's natural spoken voice, contractions, and discourse markers (honestly, I mean, pretty much). NEVER rewrite ideas or force academic words.
   - If no objective errors exist, return \`cleaned_text\` identical to \`raw_answer\` with \`had_text_fixes: false\` and empty \`text_edits\`.
2. REVIEW SELECTED VOCAB & STRUCTURES (\`selected_targets\`):
   - Check EVERY item in \`selected_targets\` (both vocabulary phrases AND grammatical structures).
   - If an item is grammatically wrong or unnatural, set \`changed: true\`, provide the natural \`fixed\` form, and a brief 1-sentence \`reason\`. Also ensure \`cleaned_text\` uses the fixed form where it appeared.
   - If all selected items are already natural and correct (or if \`selected_targets\` is empty), set \`had_target_fixes: false\`.
3. ${divideRule}
4. SUGGEST TARGETS (\`suggested_targets\`):
   - Extract 4-6 high-value vocabulary phrases, collocations, idioms, or useful spoken grammatical structures that ALREADY appear in \`cleaned_text\` (excluding duplicates of \`selected_targets\`).
5. Never use em dashes or en dashes. Return strictly valid JSON.`;

  return callSpeakingStudyGemini<SpeakingPrepareResult>(
    systemPrompt,
    {
      part: params.part,
      prompt_title: params.promptTitle,
      raw_answer: params.rawAnswer,
      selected_targets: params.selectedTargets,
    },
    PREPARE_SCHEMA
  );
}

/* =========================================================================
   CALL 2: GENERATE COMPLETE SPEAKING STUDY PACKAGE IN ONE CALL
   ========================================================================= */
export interface StudyLanguageCard {
  id: string;
  term: string;
  cefr: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  pos: string;
  register: string;
  ipa_uk: string;
  ipa_us: string;
  meaning: string;
  collocations: string[];
  best_contexts: string[];
  example_from_answer: string;
  context_examples: string[];
  usage_note: string;
}

export interface StudyMatchingPair {
  id: string;
  term: string;
  meaning: string;
}

export interface StudyPerPartExercises {
  part_id: number;
  cue_title: string;
  drag_and_drop: Array<{
    id: string;
    source_sentence: string;
    locked_target_phrases: string[];
    ordered_chunks: string[];
  }>;
  missing_word: Array<{
    id: string;
    sentence_with_blank: string;
    target_answer: string;
    accepted_variants: string[];
    meaning_hint: string;
    letter_hint: string;
  }>;
  grammar_cloze: Array<{
    id: string;
    full_sentence: string;
    prompt_sentence: string;
    blanks: Array<{
      index: number;
      cue: string;
      accepted: string[];
      grammar_tag: string;
    }>;
  }>;
}

export interface StudyContextTransferItem {
  id: string;
  scenario: string;
  required_vocab: string[];
  starter_idea: string;
}

export interface SpeakingStudyPackage {
  topic_label: string;
  language_cards: StudyLanguageCard[];
  meaning_matching: StudyMatchingPair[];
  per_part_exercises: StudyPerPartExercises[];
  context_transfer: StudyContextTransferItem[];
}

const STUDY_PACKAGE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    topic_label: { type: 'STRING' },
    language_cards: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          term: { type: 'STRING' },
          cefr: { type: 'STRING', enum: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] },
          pos: { type: 'STRING' },
          register: { type: 'STRING' },
          ipa_uk: { type: 'STRING' },
          ipa_us: { type: 'STRING' },
          meaning: { type: 'STRING' },
          collocations: { type: 'ARRAY', items: { type: 'STRING' } },
          best_contexts: { type: 'ARRAY', items: { type: 'STRING' } },
          example_from_answer: { type: 'STRING' },
          context_examples: { type: 'ARRAY', items: { type: 'STRING' } },
          usage_note: { type: 'STRING' },
        },
        required: [
          'id',
          'term',
          'cefr',
          'pos',
          'register',
          'ipa_uk',
          'ipa_us',
          'meaning',
          'collocations',
          'best_contexts',
          'example_from_answer',
          'context_examples',
          'usage_note',
        ],
      },
    },
    meaning_matching: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          term: { type: 'STRING' },
          meaning: { type: 'STRING' },
        },
        required: ['id', 'term', 'meaning'],
      },
    },
    per_part_exercises: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          part_id: { type: 'INTEGER' },
          cue_title: { type: 'STRING' },
          drag_and_drop: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                source_sentence: { type: 'STRING' },
                locked_target_phrases: { type: 'ARRAY', items: { type: 'STRING' } },
                ordered_chunks: { type: 'ARRAY', items: { type: 'STRING' } },
              },
              required: ['id', 'source_sentence', 'locked_target_phrases', 'ordered_chunks'],
            },
          },
          missing_word: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                sentence_with_blank: { type: 'STRING' },
                target_answer: { type: 'STRING' },
                accepted_variants: { type: 'ARRAY', items: { type: 'STRING' } },
                meaning_hint: { type: 'STRING' },
                letter_hint: { type: 'STRING' },
              },
              required: [
                'id',
                'sentence_with_blank',
                'target_answer',
                'accepted_variants',
                'meaning_hint',
                'letter_hint',
              ],
            },
          },
          grammar_cloze: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                full_sentence: { type: 'STRING' },
                prompt_sentence: { type: 'STRING' },
                blanks: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      index: { type: 'INTEGER' },
                      cue: { type: 'STRING' },
                      accepted: { type: 'ARRAY', items: { type: 'STRING' } },
                      grammar_tag: { type: 'STRING' },
                    },
                    required: ['index', 'cue', 'accepted', 'grammar_tag'],
                  },
                },
              },
              required: ['id', 'full_sentence', 'prompt_sentence', 'blanks'],
            },
          },
        },
        required: ['part_id', 'cue_title', 'drag_and_drop', 'missing_word', 'grammar_cloze'],
      },
    },
    context_transfer: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          scenario: { type: 'STRING' },
          required_vocab: { type: 'ARRAY', items: { type: 'STRING' } },
          starter_idea: { type: 'STRING' },
        },
        required: ['id', 'scenario', 'required_vocab', 'starter_idea'],
      },
    },
  },
  required: [
    'topic_label',
    'language_cards',
    'meaning_matching',
    'per_part_exercises',
    'context_transfer',
  ],
};

export async function runSpeakingStudyGenerator(params: {
  part: SpeakingPartMode;
  promptTitle: string;
  parts: PreparedSpeakingPart[];
  selectedTargets: string[];
}): Promise<SpeakingStudyPackage> {
  const systemPrompt = `You are an IELTS Speaking self-study curriculum generator. In ONE compact, high-precision JSON response, build the complete speaking self-study package from the learner's prepared answer parts and \`selected_targets\` (which include both vocabulary and spoken grammatical structures).

RULES:
1. \`language_cards\` (1 card per item in \`selected_targets\`):
   - Provide accurate UK & US IPA in slashes, CEFR level, POS (e.g. "collocation", "phrasal verb", "idiom", "structure", "adjective"), register, concise meaning, and 2-4 natural collocations.
   - \`best_contexts\`: 2-3 specific real-world speaking situations or IELTS topics where this phrase or structure applies MOST naturally (e.g. "Talking about high prices or budgets", "Explaining why you admire someone").
   - \`example_from_answer\`: the exact sentence from the learner's own answer containing this target (or closest natural adaptation if inflected).
   - \`context_examples\`: 2 fresh, natural spoken examples using this target in those \`best_contexts\`.
   - \`usage_note\`: 1 short practical tip on how to deploy it naturally in speech.
2. \`meaning_matching\`: 1 crisp pair per target (up to 6 pairs) with a short, unmistakable meaning cue.
3. \`per_part_exercises\`: generate 1 entry for EVERY part in \`parts\` (1 part for P1/P3; 3-5 parts for P2):
   - \`drag_and_drop\` (1-3 sentences from that part): lock multi-word target phrases inside \`locked_target_phrases\` as exact substrings of \`source_sentence\`.
   - \`missing_word\` (1-3 items from that part): replace ONLY the target phrase with "___", give a concise \`meaning_hint\`, \`letter_hint\` (e.g. "s___ o_"), and \`accepted_variants\`.
   - \`grammar_cloze\` (1-2 sentences from that part): blank ONLY unambiguous closed-class/morphological slots using "_____" + "(cue)" (verb tense/form, fixed preposition, or word form). Never blank open-ended content nouns.
4. \`context_transfer\` (2-3 fresh IELTS Speaking scenarios OUTSIDE the original prompt): realistic questions matching \`best_contexts\`, 1-2 \`required_vocab\` items, and a 1-sentence \`starter_idea\`.
5. Never use em dashes or en dashes. Return strictly valid JSON.`;

  return callSpeakingStudyGemini<SpeakingStudyPackage>(
    systemPrompt,
    {
      part: params.part,
      prompt_title: params.promptTitle,
      parts: params.parts,
      selected_targets: params.selectedTargets,
    },
    STUDY_PACKAGE_SCHEMA
  );
}
