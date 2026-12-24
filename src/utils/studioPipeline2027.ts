/**
 * studioPipeline2027.ts
 *
 * Track A (Part 1) Gemini Production Pipeline:
 *  - Guide 1: Conservative Proofreader (Grammarly-basic, preserves voice & spoken fillers)
 *  - Guide 2: Universal Vocabulary Enrichment (Oxford / Cambridge / CEFR / US+UK IPA / 3 examples)
 *  - Guide 4: Auto-Chunking Engine (4 logical chunks for SP2; paragraph/argument blocks for WT2)
 *  - Guide 5: JS-Safe Exercise Generator (Phrase-safe Drag-and-Drop, Missing Word, Grammar Cloze, Context Transfer)
 */
import { getGeminiApiKey } from './geminiGrader';
import { serializeTaxonomyForPrompt, type TaxonomyNode } from '../data/taxonomy2027';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

const REQUEST_TIMEOUT_MS = 24_000;

async function callStudioGemini<T>(
  systemPrompt: string,
  userPayload: unknown,
  responseSchema: unknown
): Promise<T> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets for GitHub Pages).'
    );
  }

  let lastError = 'Could not reach Gemini API.';

  for (let i = 0; i < MODELS.length; i++) {
    const model = MODELS[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 900));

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
   GUIDE 1: CONSERVATIVE PROOFREADER
   ========================================================================= */
export interface ProofreadEdit {
  original: string;
  corrected: string;
  type: 'spelling' | 'punctuation' | 'grammar' | 'capitalization';
  reason: string;
}

export interface ProofreadResult {
  cleaned_text: string;
  had_changes: boolean;
  edits: ProofreadEdit[];
}

const PROOFREAD_SCHEMA = {
  type: 'OBJECT',
  properties: {
    cleaned_text: { type: 'STRING' },
    had_changes: { type: 'BOOLEAN' },
    edits: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          original: { type: 'STRING' },
          corrected: { type: 'STRING' },
          type: {
            type: 'STRING',
            enum: ['spelling', 'punctuation', 'grammar', 'capitalization'],
          },
          reason: { type: 'STRING' },
        },
        required: ['original', 'corrected', 'type', 'reason'],
      },
    },
  },
  required: ['cleaned_text', 'had_changes', 'edits'],
};

export async function runConservativeProofreader(
  text: string,
  mode: 'speaking' | 'writing'
): Promise<ProofreadResult> {
  const systemPrompt = `You are a strictly conservative proofreader (Grammarly-basic level) for an English learning app.
Input mode: "${mode}".

RULES:
1. Fix ONLY objective mechanical errors: spelling, capitalization, end punctuation (periods/question marks), obvious apostrophes, duplicated words, and undeniable grammar slips (subject-verb agreement, broken tense/verb form, missing obligatory preposition/article).
2. NEVER upgrade vocabulary, paraphrase, make the text "sound smarter," or change the user's tone or ideas.
3. If MODE is "speaking": preserve contractions (I'm, don't, gonna), spoken discourse markers (honestly, I mean, pretty much, literally), and natural sentence fragments. Only add basic punctuation so the transcript is cleanly segmented.
4. If MODE is "writing": preserve the user's exact argument and lexical choices; fix only objective grammar, spelling, and punctuation errors.
5. If the text has zero objective errors, return the exact original text unchanged with an empty edits array.
6. Never use em dashes or en dashes in your explanations.

Return strictly valid JSON.`;

  return callStudioGemini<ProofreadResult>(systemPrompt, { mode, text }, PROOFREAD_SCHEMA);
}

/* =========================================================================
   GUIDE 4: AUTO-CHUNKING ENGINE
   ========================================================================= */
export interface StudioChunk {
  chunk_id: number;
  cue_title: string;
  word_count: number;
  text: string;
  matched_target_language: string[];
}

export interface AutoChunkResult {
  chunks: StudioChunk[];
  unmatched_target_language: string[];
}

const CHUNKER_SCHEMA = {
  type: 'OBJECT',
  properties: {
    chunks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          chunk_id: { type: 'INTEGER' },
          cue_title: { type: 'STRING' },
          word_count: { type: 'INTEGER' },
          text: { type: 'STRING' },
          matched_target_language: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['chunk_id', 'cue_title', 'word_count', 'text', 'matched_target_language'],
      },
    },
    unmatched_target_language: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['chunks', 'unmatched_target_language'],
};

export async function runAutoChunker(params: {
  mode: 'sp2_script' | 'wt2_essay' | 'wt2_reading';
  promptTitle: string;
  userCues?: string[];
  fullText: string;
  targetLanguage: string[];
}): Promise<AutoChunkResult> {
  const systemPrompt = `You are an IELTS content segmenter. Split the user's long-form text into logical study chunks so each chunk behaves like a standalone Speaking Part 1 answer (or short WT2 paragraph).

RULES:
1. For "sp2_script": produce exactly 4 chunks (~40-75 words each; acceptable range 35-95 words). For "wt2_essay" / "wt2_reading": produce 1 chunk per logical paragraph or 50-95 word argument block.
2. NEVER break mid-sentence. Preserve 100% of the cleaned text verbatim across chunks (concatenating chunks must equal full_text).
3. Assign a crisp 3-7 word cue_title to each chunk (aligned with user_cues when applicable).
4. Map every item in target_language to the chunk_id where it appears (allowing natural inflections).
5. Return strictly valid JSON.`;

  return callStudioGemini<AutoChunkResult>(
    systemPrompt,
    {
      mode: params.mode,
      prompt_title: params.promptTitle,
      user_cues: params.userCues ?? [],
      full_text: params.fullText,
      target_language: params.targetLanguage,
    },
    CHUNKER_SCHEMA
  );
}

/* =========================================================================
   GUIDE 2: UNIVERSAL VOCABULARY ENRICHMENT (OXFORD / CAMBRIDGE / CEFR)
   ========================================================================= */
export interface EnrichedVocabItem {
  canonical_key: string;
  display_term: string;
  meaning_en: string;
  meaning_vi: string;
  ipa_us: string;
  ipa_uk: string;
  pos: string;
  phrase_type: string;
  cefr_level: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  register: string;
  connotation: string;
  grammar_structures: string[];
  collocations: string[];
  examples: Array<{ context_tag: string; sentence: string }>;
  usage_notes: string;
  topic_ids: string[];
  suggested_new_topic: string | null;
}

const ENRICH_BATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          canonical_key: { type: 'STRING' },
          display_term: { type: 'STRING' },
          meaning_en: { type: 'STRING' },
          meaning_vi: { type: 'STRING' },
          ipa_us: { type: 'STRING' },
          ipa_uk: { type: 'STRING' },
          pos: { type: 'STRING' },
          phrase_type: { type: 'STRING' },
          cefr_level: { type: 'STRING', enum: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] },
          register: { type: 'STRING' },
          connotation: { type: 'STRING' },
          grammar_structures: { type: 'ARRAY', items: { type: 'STRING' } },
          collocations: { type: 'ARRAY', items: { type: 'STRING' } },
          examples: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                context_tag: { type: 'STRING' },
                sentence: { type: 'STRING' },
              },
              required: ['context_tag', 'sentence'],
            },
          },
          usage_notes: { type: 'STRING' },
          topic_ids: { type: 'ARRAY', items: { type: 'STRING' } },
          suggested_new_topic: { type: 'STRING', nullable: true },
        },
        required: [
          'canonical_key',
          'display_term',
          'meaning_en',
          'meaning_vi',
          'ipa_us',
          'ipa_uk',
          'pos',
          'phrase_type',
          'cefr_level',
          'register',
          'connotation',
          'grammar_structures',
          'collocations',
          'examples',
          'usage_notes',
          'topic_ids',
        ],
      },
    },
  },
  required: ['items'],
};

export async function runUniversalVocabEnricherBatch(params: {
  terms: string[];
  sourceContext: string;
  taxonomyNodes: TaxonomyNode[];
}): Promise<EnrichedVocabItem[]> {
  const taxonomyJson = serializeTaxonomyForPrompt(params.taxonomyNodes);
  const systemPrompt = `You are a lexicographer following Oxford Learner's Dictionaries, Cambridge Dictionary, and CEFR English Vocabulary Profile standards.
Enrich EVERY term in the input array for a unified Vocabulary Inventory.

AVAILABLE TAXONOMY (map topic_ids strictly to these IDs or "general"):
${taxonomyJson}

REQUIREMENTS FOR EACH TERM:
1. Normalize canonical_key (lowercase, trimmed lemma).
2. Provide accurate US and UK IPA transcriptions in slashes.
3. Assign strict pos (noun, verb, adjective, adverb, preposition, conjunction, interjection, phrase) and phrase_type (single_word, collocation, phrasal_verb, idiom, discourse_marker, fixed_expression, grammatical_structure).
4. Assign cefr_level (A1-C2), register (formal, academic, neutral, informal, spoken_conversational, slang, literary, humorous_ironic), and connotation (positive, neutral, negative, approving, disapproving, context_dependent).
5. List 2-4 grammar_structures and 3-5 high-frequency collocations.
6. Write exactly 3 natural example sentences:
   - context_tag: "spoken" (everyday conversational)
   - context_tag: "topic_or_everyday" (aligned with source_context if provided)
   - context_tag: "academic_or_dialogue" (semi-formal / essay-ready or natural dialogue if spoken-only)
7. Map to 1-3 matching topic_ids from available_topics (or "general"). Only set suggested_new_topic if no existing topic fits; otherwise null.
8. Never use em dashes or en dashes. Return strictly valid JSON.`;

  const res = await callStudioGemini<{ items: EnrichedVocabItem[] }>(
    systemPrompt,
    {
      terms: params.terms,
      source_context: params.sourceContext,
      allow_new_suggestion: true,
    },
    ENRICH_BATCH_SCHEMA
  );
  return res.items || [];
}

/* =========================================================================
   GUIDE 5: JS-SAFE EXERCISE GENERATOR & CONTEXT TRANSFER
   ========================================================================= */
export interface JsSafeExercisePack {
  unit_id: string;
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
  context_transfer: Array<{
    id: string;
    scenario: string;
    required_vocab: string[];
    starter_idea: string;
  }>;
}

const EXERCISE_PACK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    unit_id: { type: 'STRING' },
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
  required: ['unit_id', 'drag_and_drop', 'missing_word', 'grammar_cloze', 'context_transfer'],
};

export async function runJsSafeExerciseGenerator(params: {
  unitId: string;
  mode: 'speaking' | 'writing';
  text: string;
  targetLanguage: string[];
}): Promise<JsSafeExercisePack> {
  const systemPrompt = `You are a deterministic IELTS exercise author. Generate a JS-safe exercise pack from the learner's text and target_language so that automated JavaScript grading NEVER breaks on synonyms.

STRICT GUARDRAILS:
1. drag_and_drop (2-4 sentences from text):
   - Lock EVERY multi-word item in target_language as a single indivisible string inside \`locked_target_phrases\`.
   - Split \`source_sentence\` into 4-7 clean syntactic chunks in \`ordered_chunks\` where each locked phrase appears verbatim as its own chunk.
2. missing_word (1 item per target_language found in text, up to 5 items):
   - Replace ONLY the exact target item with "___" in \`sentence_with_blank\`.
   - Provide \`meaning_hint\`, \`letter_hint\` (e.g. "p___ m___"), and \`accepted_variants\` (including contractions/inflections).
3. grammar_cloze (2-3 sentences):
   - Blank ONLY unambiguous closed-class or morphologically constrained slots using "_____" followed by "(cue)" in \`prompt_sentence\`:
     * Verb tense/form: e.g. "I've been _____ (teach) myself" -> accepted: ["teaching"]
     * Fixed prepositions/particles: e.g. "settle _____ (prep) an aesthetic" -> accepted: ["on"]
     * Word-form transformation: e.g. "_____ (prohibit) expensive" -> accepted: ["prohibitively"]
   - FORBIDDEN: Never blank open-ended content nouns or adjectives without a root cue.
4. context_transfer (2-3 fresh scenarios OUTSIDE the original text):
   - Give a realistic real-world scenario, 1-2 \`required_vocab\` items from target_language, and a 1-sentence \`starter_idea\`.
5. Never use em dashes or en dashes. Return strictly valid JSON.`;

  return callStudioGemini<JsSafeExercisePack>(
    systemPrompt,
    {
      unit_id: params.unitId,
      mode: params.mode,
      text: params.text,
      target_language: params.targetLanguage,
    },
    EXERCISE_PACK_SCHEMA
  );
}
