/**
 * speakingStudyPipeline.ts
 *
 * Streamlined 2-Call Speaking Self-Study Pipeline (Parts 1, 2, 3):
 *  - Call 1 (`runSpeakingPrepare`):
 *      Supports TWO learner modes:
 *        a) `guided` ("Help me find good language"):
 *           - Conservative cleanup + Part 2 divider (3-5 parts, ~60-80w each; P1 & P3 undivided)
 *           - Recommends i and i+1 language upgrades tailored to learner's current level, goal & recent weaknesses
 *           - Extracts the best i / i+1 vocabulary & structures for the learner to pick (each or all)
 *        b) `manual` ("I'll type my own language"):
 *           - Conservative cleanup + Part 2 divider
 *           - Reviews EVERY learner-chosen vocab & structure (fixes broken structures + optional i+1 recommendations)
 *      Pauses for learner approval before Call 2!
 *  - Call 2 (`runSpeakingStudyGenerator`):
 *      1 single token-saving call generating:
 *      - Language cards for ALL selected targets (with `best_contexts`, example from answer, 2 context examples)
 *      - Meaning Matching for ALL selected targets (reuses existing side-by-side MatchingExercise!)
 *      - Per-Part Exercises covering ALL words & phrases in each part:
 *          * Drag & Drop (whole part, locking all target phrases)
 *          * Missing Word Recall (all target phrases in the part)
 *          * Weakness-Driven Grammar & Form Cloze (4-6 questions focusing on high-frequency level weak points:
 *            articles, prepositions, plurals, subject-verb agreement, word forms, relative pronouns, etc.)
 *          * Whole Part speaking cue bullets
 *      - Whole Prompt speaking cue bullets
 *      - Context Transfer scenarios covering ALL selected targets
 */
import { getGeminiApiKey } from './geminiGrader';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

const REQUEST_TIMEOUT_MS = 45_000;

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
   CALL 1: PREPARE (CLEANUP + i/i+1 UPGRADE ADVISOR + PART 2 DIVIDER)
   ========================================================================= */
export type SpeakingPartMode = 'part1' | 'part2' | 'part3';
export type LearnerSelectionMode = 'guided' | 'manual';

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

export interface LanguageUpgradeSuggestion {
  id: string;
  original_span: string;
  upgraded_span: string;
  target_phrase: string;
  level_tag: string;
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
  recommended_upgrades: LanguageUpgradeSuggestion[];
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
    recommended_upgrades: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          original_span: { type: 'STRING' },
          upgraded_span: { type: 'STRING' },
          target_phrase: { type: 'STRING' },
          level_tag: { type: 'STRING' },
          reason: { type: 'STRING' },
        },
        required: ['id', 'original_span', 'upgraded_span', 'target_phrase', 'level_tag', 'reason'],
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
    'recommended_upgrades',
    'parts',
    'suggested_targets',
  ],
};

export async function runSpeakingPrepare(params: {
  part: SpeakingPartMode;
  selectionMode: LearnerSelectionMode;
  currentLevel: string;
  targetGoal: string;
  recentWeaknesses: string[];
  promptTitle: string;
  rawAnswer: string;
  selectedTargets: string[];
}): Promise<SpeakingPrepareResult> {
  const divideRule =
    params.part === 'part2'
      ? `PART 2 DIVIDER (MANDATORY): Split \`cleaned_text\` into 3 to 5 logical parts (target 4 parts, ~60-80 words each). Never split mid-sentence. Concatenating all \`parts[].text\` must equal \`cleaned_text\` verbatim. Give each part a short 3-6 word \`cue_title\`.`
      : `PART 1 / PART 3 (DO NOT DIVIDE): Return exactly 1 part in \`parts\` containing the entire \`cleaned_text\` verbatim, with a short 3-6 word \`cue_title\`.`;

  const modeRule =
    params.selectionMode === 'guided'
      ? `GUIDED MODE ("Help me find good language"):
   - Propose 3-5 natural spoken i and i+1 upgrades in \`recommended_upgrades\` tailored to moving from ${params.currentLevel} toward ${params.targetGoal} (keeping the learner's exact meaning and natural spoken tone; never stiff essay words). Each \`original_span\` must appear verbatim in \`cleaned_text\`.
   - Extract 5-8 high-value i / i+1 vocabulary phrases & spoken structures already present in \`cleaned_text\` into \`suggested_targets\`.`
      : `MANUAL MODE ("Learner typed their own language"):
   - Review EVERY item in \`selected_targets\` (both vocab phrases and grammatical structures). If any structure/phrase is grammatically wrong or unnatural, set \`changed: true\`, provide \`fixed\` and a 1-sentence \`reason\`, and reflect the fix in \`cleaned_text\`. If all are good, set \`had_target_fixes: false\`.
   - You may optionally propose 1-3 light i+1 spoken upgrades in \`recommended_upgrades\` if helpful (each \`original_span\` verbatim in \`cleaned_text\`), plus 3-5 extra \`suggested_targets\` from \`cleaned_text\`.`;

  const systemPrompt = `You are a conservative IELTS Speaking editor and i+1 language coach.
Learner profile: Current Level = ${params.currentLevel}, Target Goal = ${params.targetGoal}.
Recent recurring weaknesses: ${params.recentWeaknesses.length > 0 ? params.recentWeaknesses.join('; ') : 'None logged yet'}.

TASKS:
1. CONSERVATIVE CLEANUP:
   - Fix ONLY objective mechanical errors in \`raw_answer\`: spelling, punctuation, broken grammar/tense/verb form, missing obligatory articles/prepositions, and broken sentence structures.
   - Preserve natural spoken voice, contractions, and discourse markers. If zero objective errors exist, return \`cleaned_text\` identical to \`raw_answer\` with \`had_text_fixes: false\` and empty \`text_edits\`.
2. ${modeRule}
3. ${divideRule}
4. Never use em dashes or en dashes. Return strictly valid JSON.`;

  return callSpeakingStudyGemini<SpeakingPrepareResult>(
    systemPrompt,
    {
      part: params.part,
      selection_mode: params.selectionMode,
      current_level: params.currentLevel,
      target_goal: params.targetGoal,
      recent_weaknesses: params.recentWeaknesses,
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
  key_cues: string[];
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
  whole_prompt_cues: string[];
  language_cards: StudyLanguageCard[];
  meaning_matching: StudyMatchingPair[];
  per_part_exercises: StudyPerPartExercises[];
  context_transfer: StudyContextTransferItem[];
}

const STUDY_PACKAGE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    topic_label: { type: 'STRING' },
    whole_prompt_cues: { type: 'ARRAY', items: { type: 'STRING' } },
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
          key_cues: { type: 'ARRAY', items: { type: 'STRING' } },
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
        required: [
          'part_id',
          'cue_title',
          'key_cues',
          'drag_and_drop',
          'missing_word',
          'grammar_cloze',
        ],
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
    'whole_prompt_cues',
    'language_cards',
    'meaning_matching',
    'per_part_exercises',
    'context_transfer',
  ],
};

export async function runSpeakingStudyGenerator(params: {
  part: SpeakingPartMode;
  currentLevel: string;
  targetGoal: string;
  recentWeaknesses: string[];
  promptTitle: string;
  parts: PreparedSpeakingPart[];
  selectedTargets: string[];
}): Promise<SpeakingStudyPackage> {
  const systemPrompt = `You are an IELTS Speaking self-study curriculum generator. Build the COMPLETE speaking self-study package in ONE compact JSON response.
Learner profile: Current Level = ${params.currentLevel}, Target Goal = ${params.targetGoal}.
Recent recurring weaknesses: ${params.recentWeaknesses.length > 0 ? params.recentWeaknesses.join('; ') : 'Common IELTS Speaking weak points (articles, prepositions, plural -s, subject-verb agreement, countability, word forms, relative clauses)'}.

STRICT COVERAGE RULES:
1. \`language_cards\`: Generate 1 card for EVERY SINGLE item in \`selected_targets\` (do not drop any!).
   - UK & US IPA in slashes, CEFR, POS, register, concise meaning, 2-4 collocations.
   - \`best_contexts\`: 2-3 specific real-world speaking situations where this phrase/structure applies MOST naturally.
   - \`example_from_answer\`: exact sentence from the learner's own answer containing this target.
   - \`context_examples\`: 2 fresh natural spoken examples in those \`best_contexts\`.
   - \`usage_note\`: 1 short practical tip.
2. \`meaning_matching\`: Generate 1 crisp pair for EVERY SINGLE item in \`selected_targets\` (no cap; 100% coverage!).
3. \`per_part_exercises\`: Generate 1 entry for EVERY part in \`parts\`:
   - \`key_cues\`: 3-4 concise memory cue bullets (3-6 words each) so the learner can recite the WHOLE part from memory.
   - \`drag_and_drop\`: Cover the WHOLE part! Include EVERY sentence in that part that contains any target word/phrase (or key collocation from the part), locking ALL multi-word target phrases verbatim in \`locked_target_phrases\`.
   - \`missing_word\`: Include an item for EVERY target word & phrase appearing in that part (do not cap at 3; cover all of them!). Replace ONLY the exact target with "___", give \`meaning_hint\`, \`letter_hint\`, and \`accepted_variants\`.
   - \`grammar_cloze\`: Generate 4-6 high-value questions per part tailored to ${params.currentLevel} -> ${params.targetGoal} weaknesses!
     * DO NOT only test verb forms! Mix high-frequency, easily-missed accuracy points: articles (a/an/the), fixed prepositions (on/in/at/to/of/for), singular/plural nouns, subject-verb agreement, uncountable nouns, comparatives/superlatives, relative pronouns (who/which/that/where), word-form transformations, and verb patterns (gerund vs infinitive).
     * Focus on realistic high-impact weak points for ${params.currentLevel}, not obscure textbook trivia.
     * Use "_____" + short cue like "(article)", "(prep)", "(plural)", "(word form: prohibit)", "(relative pronoun)" so every blank has an unambiguous answer.
4. \`whole_prompt_cues\`: 4-6 concise speaking cue bullets covering the ENTIRE prompt from start to finish for full cohesive delivery practice.
5. \`context_transfer\`: Generate enough fresh real-world Speaking scenarios (typically 3-6 scenarios) so that EVERY SINGLE item in \`selected_targets\` is assigned in \`required_vocab\` at least once across the transfer scenarios!
6. Never use em dashes or en dashes. Return strictly valid JSON.`;

  return callSpeakingStudyGemini<SpeakingStudyPackage>(
    systemPrompt,
    {
      part: params.part,
      current_level: params.currentLevel,
      target_goal: params.targetGoal,
      recent_weaknesses: params.recentWeaknesses,
      prompt_title: params.promptTitle,
      parts: params.parts,
      selected_targets: params.selectedTargets,
    },
    STUDY_PACKAGE_SCHEMA
  );
}
