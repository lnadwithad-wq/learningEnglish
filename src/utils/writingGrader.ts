/**
 * writingGrader.ts
 *
 * Batched client-side Gemini API grader for C1–C2 Academic & Analytical Writing:
 *  - Mode A (`gradeWritingSentenceBatch`): Rewrites, Transfers, and Construct Practice
 *  - Mode B (`gradeWritingParagraph`): Extended Paragraph, Craft, and Essay prompts
 *
 * Strictly implements `docs/writing_grading_guide.md`:
 *  - No scores, no band numbers, no memorization policing
 *  - Evaluates strictly as C1–C2 written prose (grammar, punctuation, collocations,
 *    written register, and prompt/key-word/construct requirement)
 */
import type {
  WritingParagraphFeedback,
  WritingSentenceFeedback,
} from '../types/writingAi';
import { getGeminiApiKey } from './geminiGrader';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

const REQUEST_TIMEOUT_MS = 22_000;

function isWrittenDraftMissing(raw: string, minWords = 3): boolean {
  const words = (raw || '')
    .trim()
    .split(/\s+/)
    .filter((w) => /[a-zA-Z0-9]/.test(w));
  return words.length < minWords;
}

function makeMissingSentenceResult(itemId: string): WritingSentenceFeedback {
  return {
    item_id: itemId,
    status: 'missing',
    verdict: "You haven't written an answer yet.",
    grammar_fixes: [],
    collocation_and_style: [],
    requirement_check: {
      met: false,
      how_to_fix: '',
    },
  };
}

const WRITING_SENTENCE_SYSTEM_PROMPT = `You are a sharp, no-frills C1-C2 academic and analytical English writing editor evaluating a batch of sentence-level writing drills (key-word rewrites, cross-topic transfers, or reading construct transformations).

THE WRITER'S GOAL:
Write crisp, accurate, idiomatic educated written prose (think The Economist or Aeon: precise collocations, clean syntax, appropriate formal/neutral written register — never casual spoken filler and never bloated, artificial "IELTS thesaurus" phrasing).

WHAT YOU RECEIVE:
A JSON object containing an array of \`items\`. Each item has:
- \`item_id\`: string
- \`task_type\`: "rewrite" | "transfer" | "source_rewrite"
- \`prompt\`: the original sentence or task prompt
- \`cue\`: required key word, target expression, or construct pattern (may be empty)
- \`new_context\`: optional transfer context or target domain
- \`criteria\`: optional explicit assessment criteria array
- \`model_answer\`: reference solution (for meaning/direction only — NOT a script to copy verbatim)
- \`user_answer\`: what the learner actually wrote

GRADING RULES:
1. NO SCORES OR BAND NUMBERS. Keep every note tight, direct, and practical.
2. EVALUATE STRICTLY AS WRITTEN ENGLISH (NOT SPOKEN CHAT):
   - Flag real grammar errors (articles, verb tense, prepositions, agreement, word order, clause structure), punctuation errors (comma splices, run-ons, missing essential commas), unnatural collocations, and overly casual spoken phrasing (contractions, "a lot of", "kind of", "things like that").
3. NEVER POLICE MEMORIZATION:
   - Do NOT mark a sentence wrong just because it uses different syntax, synonyms, or clause order than \`model_answer\`. If the meaning is faithful, the grammar & collocations are clean, the register is appropriate for written prose, and the prompt/cue/criteria requirement is satisfied, mark \`accurate\`.
4. SEPARATE LANGUAGE QUALITY FROM REQUIREMENT FULFILLMENT:
   - Choose \`status\` strictly from these 4 values:
     - "missing": blank, under 3 meaningful words, or unfinished fragment.
     - "accurate": grammatically clean, idiomatic written collocations & register, preserves intended meaning, AND satisfies the cue / key word / construct / context requirement.
     - "works_missing_target": grammatically solid, natural C1-C2 written prose, BUT failed to use the required \`cue\`/construct, drifted from the prompt's \`new_context\`, or missed a stated criterion.
     - "needs_polish": has at least one real grammar, punctuation, collocation, register, or meaning accuracy error (whether or not the cue was used).
5. TARGETED ERROR TYPES ONLY:
   - Tag real slips using strictly: "grammar", "article", "tense", "preposition", "agreement", "word_order", "collocation", "word_choice", "punctuation", "register", "clause_structure".
6. COLLOCATION & STYLE UPGRADES (NO BLOATED CLICHÉS):
   - Only populate \`collocation_and_style\` when a phrase genuinely sounds awkward, translated, wordy, or too casual for educated writing.
   - If the sentence already reads crisply, return \`collocation_and_style: []\`.
7. PERSONALIZE \`requirement_check.how_to_fix\`:
   - If \`met\` is false, write ONE short sentence showing how to adjust the learner's OWN sentence to satisfy the cue/construct/requirement (do not just paste back \`model_answer\`).
   - If \`met\` is true, set \`how_to_fix\` to "".
8. KEEP IT TIGHT:
   - \`verdict\`: 1 crisp sentence (max 28 words).
   - \`grammar_fixes\`: max 3 items ([] if clean).
   - \`collocation_and_style\`: max 2 items ([] if clean).
   - Never use em dashes or en dashes anywhere in your output.

Return ONLY valid JSON matching the required schema, with one result object per input item in the exact same order.`;

const WRITING_PARAGRAPH_SYSTEM_PROMPT = `You are a sharp, no-frills C1-C2 academic and analytical English writing editor evaluating a learner's paragraph or essay draft.

THE WRITER'S GOAL:
Write clear, authoritative, idiomatic C1-C2 analytical prose (concise, logically tight, precise collocations, balanced qualification — never robotic IELTS templates or inflated thesaurus wording).

WHAT YOU RECEIVE:
A JSON object with:
- \`prompt\`: the writing or craft task
- \`operation\`: optional craft operation focus (e.g., concession, qualification)
- \`extra_guidance\`: optional prompt guidance
- \`suggested_language\`: array of target expressions from the unit
- \`user_draft\`: the learner's full written text

GRADING RULES:
1. NO SCORES, NO BAND NUMBERS, NO GENERIC PRAISE.
2. EVALUATE ACROSS FIVE WRITTEN LENSES:
   - Task & Logic: Is the argument directly on-prompt, logically coherent, well-qualified, and free of circular claims?
   - Cohesion & Flow: Do sentences build smoothly through referential cohesion and varied syntax (without mechanical "Furthermore / Moreover" stuffing)?
   - Grammar & Collocation Fixes: Catch genuine written errors (articles, tense, prepositions, agreement, punctuation/comma splices, clause structure, unnatural collocations, register slips).
   - Precision & Style Upgrades: Offer tighter, sharper C1-C2 written phrasing only where wording feels vague, wordy, translated, or conversational.
   - Target Expression Check: Identify which \`suggested_language\` items appeared naturally (including valid tense/inflection/modifier adaptations), which were missed, and give ONE concrete example showing how to weave 1 or 2 missed items into the learner's OWN paragraph.
3. CHOOSE \`status\` STRICTLY FROM:
   - "missing": blank or under 10 meaningful words.
   - "strong": clear reasoning, smooth cohesion, clean grammar & written collocations, appropriate academic register, and strong use of target expressions.
   - "works_missing_target": strong, clean, well-reasoned C1-C2 writing, just missed using the suggested target expressions or optional craft focus.
   - "needs_polish": has real grammar/punctuation/collocation slips, register clashes, or logic/cohesion gaps worth fixing.
4. KEEP IT COMPACT & SCANNABLE:
   - \`verdict\`: 1-2 crisp editorial sentences (max 40 words).
   - \`strengths\`: max 2 specific concrete observations ([] if missing).
   - \`task_and_logic\`: 1-2 concise sentences (or "" if spotless).
   - \`cohesion_and_flow\`: 1-2 concise sentences (or "" if spotless).
   - \`grammar_and_collocation_fixes\`: max 6 items ([] if clean).
   - \`precision_upgrades\`: max 4 items ([] if already concise and sharp).
   - Never use em dashes or en dashes anywhere in your output.

Return ONLY valid JSON matching the required schema.`;

const WRITING_ERROR_ENUM = [
  'grammar',
  'article',
  'tense',
  'preposition',
  'agreement',
  'word_order',
  'collocation',
  'word_choice',
  'punctuation',
  'register',
  'clause_structure',
];

const WRITING_SENTENCE_SCHEMA = {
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
            enum: ['accurate', 'works_missing_target', 'needs_polish', 'missing'],
          },
          verdict: { type: 'STRING' },
          grammar_fixes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                type: { type: 'STRING', enum: WRITING_ERROR_ENUM },
                you_wrote: { type: 'STRING' },
                fix: { type: 'STRING' },
                note: { type: 'STRING' },
              },
              required: ['type', 'you_wrote', 'fix', 'note'],
            },
          },
          collocation_and_style: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                you_wrote: { type: 'STRING' },
                sharper_written: { type: 'STRING' },
                why: { type: 'STRING' },
              },
              required: ['you_wrote', 'sharper_written', 'why'],
            },
          },
          requirement_check: {
            type: 'OBJECT',
            properties: {
              met: { type: 'BOOLEAN' },
              how_to_fix: { type: 'STRING' },
            },
            required: ['met', 'how_to_fix'],
          },
        },
        required: [
          'item_id',
          'status',
          'verdict',
          'grammar_fixes',
          'collocation_and_style',
          'requirement_check',
        ],
      },
    },
  },
  required: ['results'],
};

const WRITING_PARAGRAPH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: {
      type: 'STRING',
      enum: ['strong', 'works_missing_target', 'needs_polish', 'missing'],
    },
    verdict: { type: 'STRING' },
    strengths: { type: 'ARRAY', items: { type: 'STRING' } },
    task_and_logic: { type: 'STRING' },
    cohesion_and_flow: { type: 'STRING' },
    grammar_and_collocation_fixes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: WRITING_ERROR_ENUM },
          you_wrote: { type: 'STRING' },
          fix: { type: 'STRING' },
          note: { type: 'STRING' },
        },
        required: ['type', 'you_wrote', 'fix', 'note'],
      },
    },
    precision_upgrades: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          you_wrote: { type: 'STRING' },
          sharper_written: { type: 'STRING' },
          why: { type: 'STRING' },
        },
        required: ['you_wrote', 'sharper_written', 'why'],
      },
    },
    target_check: {
      type: 'OBJECT',
      properties: {
        used: { type: 'ARRAY', items: { type: 'STRING' } },
        missed: { type: 'ARRAY', items: { type: 'STRING' } },
        how_to_weave_in: { type: 'STRING' },
      },
      required: ['used', 'missed', 'how_to_weave_in'],
    },
  },
  required: [
    'status',
    'verdict',
    'strengths',
    'task_and_logic',
    'cohesion_and_flow',
    'grammar_and_collocation_fixes',
    'precision_upgrades',
    'target_check',
  ],
};

async function callGeminiJson<T>(
  apiKey: string,
  systemPrompt: string,
  payload: unknown,
  responseSchema: unknown
): Promise<T> {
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

export interface WritingSentenceInput {
  item_id: string;
  task_type: 'rewrite' | 'transfer' | 'source_rewrite';
  prompt: string;
  cue?: string;
  new_context?: string;
  criteria?: string[];
  model_answer: string;
  user_answer: string;
}

export async function gradeWritingSentenceBatch(
  items: WritingSentenceInput[]
): Promise<WritingSentenceFeedback[]> {
  const localMap = new Map<string, WritingSentenceFeedback>();
  const toSend: WritingSentenceInput[] = [];

  for (const item of items) {
    if (isWrittenDraftMissing(item.user_answer, 3)) {
      localMap.set(item.item_id, makeMissingSentenceResult(item.item_id));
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
    const parsed = await callGeminiJson<{ results: WritingSentenceFeedback[] }>(
      apiKey,
      WRITING_SENTENCE_SYSTEM_PROMPT,
      { exercise_type: 'writing_sentence_batch', items: toSend },
      WRITING_SENTENCE_SCHEMA
    );
    for (const r of parsed.results || []) {
      localMap.set(r.item_id, r);
    }
  }

  return items.map((it) => localMap.get(it.item_id) ?? makeMissingSentenceResult(it.item_id));
}

export interface WritingParagraphInput {
  prompt: string;
  operation?: string;
  extra_guidance?: string;
  suggested_language: string[];
  user_draft: string;
}

export async function gradeWritingParagraph(
  input: WritingParagraphInput
): Promise<WritingParagraphFeedback> {
  if (isWrittenDraftMissing(input.user_draft, 8)) {
    return {
      status: 'missing',
      verdict: 'Write at least a complete sentence or short paragraph before grading.',
      strengths: [],
      task_and_logic: '',
      cohesion_and_flow: '',
      grammar_and_collocation_fixes: [],
      precision_upgrades: [],
      target_check: {
        used: [],
        missed: input.suggested_language,
        how_to_weave_in: '',
      },
    };
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets for GitHub Pages).'
    );
  }

  return callGeminiJson<WritingParagraphFeedback>(
    apiKey,
    WRITING_PARAGRAPH_SYSTEM_PROMPT,
    input,
    WRITING_PARAGRAPH_SCHEMA
  );
}
