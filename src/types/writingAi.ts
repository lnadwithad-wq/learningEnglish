/**
 * writingAi.ts
 *
 * Strict TypeScript schemas for C1–C2 Writing Gemini API Grading:
 *  - Mode A: Batched Sentence-Level Drills (Rewrites, Transfers, Construct Practice)
 *  - Mode B: Extended Paragraph & Essay Writing (LongTextEditor)
 *  - Writing Review Queue (fresh-test flip cards matching Speaking Review Cards)
 */

export type WritingSentenceStatus = 'accurate' | 'works_missing_target' | 'needs_polish' | 'missing';

export type WritingErrorType =
  | 'grammar'
  | 'article'
  | 'tense'
  | 'preposition'
  | 'agreement'
  | 'word_order'
  | 'collocation'
  | 'word_choice'
  | 'punctuation'
  | 'register'
  | 'clause_structure';

export interface WritingGrammarFix {
  type: WritingErrorType;
  you_wrote: string;
  fix: string;
  note: string;
}

export interface WritingStyleUpgrade {
  you_wrote: string;
  sharper_written: string;
  why: string;
}

export interface WritingSentenceFeedback {
  item_id: string;
  status: WritingSentenceStatus;
  verdict: string;
  grammar_fixes: WritingGrammarFix[];
  collocation_and_style: WritingStyleUpgrade[];
  requirement_check: {
    met: boolean;
    how_to_fix: string;
  };
}

export type WritingParagraphStatus = 'strong' | 'works_missing_target' | 'needs_polish' | 'missing';

export interface WritingParagraphFeedback {
  status: WritingParagraphStatus;
  verdict: string;
  strengths: string[];
  task_and_logic: string;
  cohesion_and_flow: string;
  grammar_and_collocation_fixes: WritingGrammarFix[];
  precision_upgrades: WritingStyleUpgrade[];
  target_check: {
    used: string[];
    missed: string[];
    how_to_weave_in: string;
  };
}

export interface WritingReviewQueueItem {
  queue_id: string; // `${kind}::${item_id}`
  kind: 'rewrite' | 'transfer' | 'source_rewrite';
  topicId: string;
  topicTitle: string;
  unitId?: string;
  contextId?: string;
  item_id: string;
  prompt: string;
  cue?: string;
  badgeText?: string;
  guidance?: string;
  criteria?: string[];
  model_answer: string;
  last_status: WritingSentenceStatus;
  saved_feedback: WritingSentenceFeedback;
  pushed_at: string;
  /** Spaced repetition (+0, +1, +3, +7, +14, +30; 6 = graduated) */
  reviewStageIndex?: number;
  nextReviewDate?: string;
  lastReviewedDate?: string;
}
