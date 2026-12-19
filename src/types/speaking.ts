/**
 * speaking.ts
 *
 * Type definitions for Speaking Part 1 (51 topics), Speaking Part 2 (49 cue cards),
 * Speaking Inventory (3,006 phrases), local JS grading, and batched Gemini API grading.
 */

export interface SpeakingManifestItem {
  id: string;
  kind: 'sp1' | 'sp2';
  number: number;
  title: string;
  subject?: string;
  category?: string;
  cue_points?: string[];
  file: string;
  stats: Record<string, number>;
}

export interface SpeakingManifest {
  part1: SpeakingManifestItem[];
  part2: SpeakingManifestItem[];
  generatedAt: string;
}

export interface SpeakingInventoryPhrase {
  id: string;
  kind: 'sp1' | 'sp2';
  sourceId: string;
  sourceNumber: number;
  sourceTitle: string;
  file: string;
  phrase: string;
  meaning: string;
  type: string;
  partTitle?: string;
}

export interface SpeakingInventorySentence {
  id: string;
  kind: 'sp1' | 'sp2';
  sourceId: string;
  sourceNumber: number;
  sourceTitle: string;
  file: string;
  sentence: string;
  sourceType: 'gap_fill' | 'reconstruction';
  partTitle?: string;
}

export interface SpeakingMatchItem {
  id: string;
  round?: number;
  type?: string;
  phrase: string;
  meaning: string;
}

export interface SpeakingGapFillItem {
  id: string;
  sentence_id?: string;
  prompt: string;
  cues?: string[];
  answers: string[];
  full_sentence: string;
  note?: string;
}

export interface SpeakingErrorCorrectionItem {
  id: string;
  flawed: string;
  corrected: string;
  focus?: string;
}

export interface SpeakingReconstructionItem {
  id: string;
  sentence_id?: string;
  cues: string[];
  answer: string;
}

export interface SpeakingTransferVariant {
  label: string;
  context?: string;
  source_part?: string;
  source_id?: string;
  ielts_question?: string;
  prompt: string;
  answer?: string;
  sample_response?: string;
}

export interface SpeakingContextTransferItem {
  id: string;
  part_ref?: string;
  target_frame: string;
  transfers: SpeakingTransferVariant[];
}

export interface SpeakingPromptOutlinePart {
  part_number: number;
  title: string;
  goal: string;
  keywords: string[];
}

export interface SpeakingPromptItem {
  id: string;
  question: string;
  cue_points?: string[];
  part_outline?: SpeakingPromptOutlinePart[];
  reusable_for?: Array<{ source_part?: string; source_id?: string; text: string }>;
  target_phrases: string[];
  model_answer: string;
  additional_sentences?: string[];
}

export type SpeakingExerciseTemplate =
  | 'matching'
  | 'gap_fill'
  | 'error_correction'
  | 'reconstruction'
  | 'context_transfer'
  | 'speaking_prompt';

export interface SpeakingExerciseBlock {
  order: number;
  title: string;
  template: SpeakingExerciseTemplate;
  pass_type?: string;
  difficulty?: number | string;
  instructions?: string;
  items: unknown[];
}

export interface Sp1TopicData {
  topic_id: number;
  topic: string;
  part: string;
  stats?: Record<string, number>;
  exercises: SpeakingExerciseBlock[];
}

export interface Sp2PartData {
  part_number: number;
  part_id: string;
  title: string;
  summary?: string;
  sentence_ids?: string[];
  exercises: SpeakingExerciseBlock[];
}

export interface Sp2CardData {
  card_id: string;
  card_number: number;
  part: string;
  category: string;
  prompt: string;
  subject?: string;
  cue_points: string[];
  source_question_bank_id?: string;
  word_count?: number;
  stats?: Record<string, number>;
  parts: Sp2PartData[];
  consolidation_exercises: SpeakingExerciseBlock[];
}

/* =========================================================
   GEMINI AI FEEDBACK & SPEAKING REVIEW QUEUE
   ========================================================= */

export type SpeakingAiStatus = 'natural' | 'works_missing_target' | 'needs_polish' | 'missing';

export interface SpeakingGrammarFix {
  type:
    | 'article'
    | 'tense'
    | 'preposition'
    | 'agreement'
    | 'word_order'
    | 'word_choice'
    | 'clause_structure';
  you_said: string;
  fix: string;
  note: string;
}

export interface SpeakingNativeUpgrade {
  you_said: string;
  more_natural: string;
  why: string;
}

export interface SpeakingAiFeedback {
  item_id: string;
  status: SpeakingAiStatus;
  verdict: string;
  grammar_fixes: SpeakingGrammarFix[];
  native_upgrades: SpeakingNativeUpgrade[];
  target_check: {
    used: boolean | string[];
    missed?: string[];
    how_to_fit_it: string;
  };
  cue_points_missed?: string[];
}

export interface SpeakingReviewQueueItem {
  queue_id: string; // `${file}::${item_id}`
  file: string;
  sourceId: string;
  kind: 'sp1' | 'sp2';
  topic_title: string;
  template: 'context_transfer' | 'speaking_prompt';
  item_id: string;
  question: string;
  target: string[]; // target_frame (1-element) or target_phrases
  cue_points: string[];
  model_answer: string;
  last_status: SpeakingAiStatus;
  saved_feedback: SpeakingAiFeedback;
  pushed_at: string;
  /** Spaced repetition tracking (+0, +1, +3, +7, +14, +30; 6 = graduated) */
  reviewStageIndex?: number;
  nextReviewDate?: string;
  lastReviewedDate?: string;
}
