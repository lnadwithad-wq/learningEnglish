export interface TopicCounts {
  units: number;
  vocabulary: number;
  matching_sets: number;
  recall: number;
  rewrites: number;
  precision: number;
  writing: number;
  speaking: number;
  source_studies: number;
  source_rewrites: number;
  additional_grammar_rewrites: number;
  craft: number;
  niche_questions?: number;
}

export interface TopicMeta {
  number: number;
  topic_id: string;
  key: string;
  title: string;
  overlay: string;
  book: string;
  models?: string;
  sections: Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', string>;
  editorial_batch: number;
  counts: TopicCounts;
}

export interface LanguageItem {
  id: string;
  target: string;
  meaning: string;
  example: string;
  register: string;
  register_normalized?: string;
  surface_answer: string;
  mask?: string;
  recall_prompt: string;
  recall_id?: string;
  provenance?: string;
}

export interface MatchingOption {
  label: string;
  target_id: string;
  meaning: string;
}

export interface RewriteItem {
  id: string;
  prompt: string;
  cue: string;
  answer: string;
  type?: string;
  note?: string;
  mining_id?: string;
  linkedMiningIds?: string[];
  practiceStage?: string;
  practice_stage?: string;
  language_id?: string;
  // Batch 62–64 reading practice modes
  taskKind?: string;
  subtype?: string;
  answerKind?: string;
  assessmentCriteria?: string[];
  referenceFormIllustration?: string;
  scenario?: string;
  sourceFrame?: string;
  hideCueByDefault?: boolean;
}

export interface PrecisionItem {
  id: string;
  prompt: string;
  answer: string;
  note?: string;
  accepted_answers: string[];
  responseFormat?: string;
}

export interface WritingPrompt {
  id: string;
  prompt: string;
  operation?: string;
  optional_language_ids?: string[];
  theme?: string;
  argument_distinction?: string;
  guidance?: string;
  unit_id?: string;
  unit_ids?: string[];
  kind?: string;
}

export interface SpeakingPrompt {
  id: string;
  prompt: string;
}

export interface CraftTask {
  id: string;
  unitNumber?: string;
  operation?: string;
  prompt: string;
  guidance?: string;
}

export interface KnowledgeRetrievalItem {
  id: string;
  prompt: string;
  answer: string;
}

export interface MeaningDiscriminationItem {
  id: string;
  prompt: string;
  options: string[];
  answer: string;
  note?: string;
}

export interface ReadingQuestionItem {
  id: string;
  source: string;
  sourceLabel: string;
  locator?: string;
  prompt: string;
  answer: string;
}

export interface IntentionConstructionItem {
  id: string;
  intention: string;
  construction: string;
  meaningConstraints?: string;
  contrast?: string;
  register?: string;
  example?: string;
  rewrite?: RewriteItem;
}

export interface BridgeTaskItem {
  id: string;
  unitIds: string[];
  prompt: string;
  answer: string;
  label?: string;
}

export interface SourceMiningItem {
  id: string;
  topic?: string;
  source: string;
  sourceLabel: string;
  sourceUrl?: string | null;
  locator: string;
  pattern: string;
  functionText: string;
  originalExample: string;
  register: string;
  directPracticeIds: string[];
  verification?: string;
}

export interface FactualReference {
  id?: string;
  title: string;
  url?: string;
  scope?: string;
  units?: string[];
}

export interface NormalizedUnit {
  id: string;
  topicId: string;
  topicKey: string;
  topicTitle: string;
  number: string;
  title: string;
  subdomain?: string;
  referencesText: string;
  referenceIds: string[];
  language: LanguageItem[];
  matchingOptions: MatchingOption[];
  matchingKey: Record<string, string>;
  rewrites: RewriteItem[];
  precision: PrecisionItem[];
  knowledge: string;
  argumentsText: string;
  knowledgeRetrieval: KnowledgeRetrievalItem[];
  bridge?: string;
  craft?: CraftTask;
  writing: WritingPrompt[];
  speaking: SpeakingPrompt[];
}

export interface NormalizedTopicOverlay {
  topicId: string;
  meta: TopicMeta;
  units: NormalizedUnit[];
  sourceMining: SourceMiningItem[];
  sourceRewrites: RewriteItem[];
  additionalGrammarRewrites: RewriteItem[];
  nicheQuestionAtlas: WritingPrompt[];
  meaningDiscrimination: MeaningDiscriminationItem[];
  readingQuestions: ReadingQuestionItem[];
  intentionConstructions: IntentionConstructionItem[];
  bridgeTasks: BridgeTaskItem[];
  factualReferences: FactualReference[];
  newModelsFile?: string;
  spokenModelsMarkdown?: string;
}

export interface TransferPracticeItem {
  id: string;
  unit_id: string;
  target_context_id: string;
  new_context: string;
  practice_type: string;
  prompt: string;
  example_answer: string;
  assessment_guidance?: string;
  grading?: string;
  sense_note?: string;
  cue_mode?: string;
  optional_cue?: string;
}

export interface ContextOccurrence {
  topic: string;
  unit_id: string;
  unit_title: string;
  target: string;
  meaning: string;
  example: string;
  surface_answer: string;
  recall_prompt: string;
  register: string;
  register_normalized?: string;
  id: string;
}

export interface CompleteContextGroup {
  form_id: string;
  normalized_form: string;
  label: string;
  topic_count: number;
  contexts: ContextOccurrence[];
  sense_status?: string;
}

export interface TransferableCoreItem {
  id: string;
  function: string;
  form: string;
  meaning: string;
  example: string;
  usage_constraint?: string;
  form_index_links?: string[];
  controlled_transfer?: {
    prompt: string;
    cue: string;
    model_answer: string;
    scoring?: string;
  };
  priority?: string;
}

export interface LexicalContrastItem {
  id: string;
  group: string;
  form: string;
  meaning: string;
  example: string;
  constraint?: string;
}

export interface NounGrammarItem {
  id: string;
  group: string;
  form: string;
  grammar: string;
  example: string;
  constraint?: string;
}

export interface SenseDistinctionItem {
  id: string;
  group: string;
  form: string;
  sense: string;
  example: string;
  constraint?: string;
}

export interface SharedGrammarTarget {
  id: string;
  function: string;
  construction: string;
  control: string;
  variants?: Array<{
    id: string;
    topic?: string;
    function: string;
    construction: string;
    control: string;
  }>;
}

export interface PatternIndexItem {
  id: string;
  grammar_id: string;
  construction: string;
  function: string;
}

export interface CraftSeedItem {
  id: string;
  dimension: string;
  family: string;
  technique: string;
  example: string;
  constraint: string;
}

export interface PersonalizedPrecisionExercise {
  id: string;
  focus: string;
  prompt: string;
  answer_guidance: string;
  editorial_note?: string;
  existing_candidate_label?: string | null;
  existing_context_ids?: string[];
}

export interface GapSupplement {
  id: string;
  topic_number: number;
  topic: string;
  title: string;
  knowledge: string;
  reference?: string;
  language: Array<{
    id: string;
    form: string;
    meaning: string;
    example: string;
  }>;
  recall?: {
    question: string;
    guidance: string;
  };
  production_prompt?: string;
}

export interface UnitIndexEntry {
  id: string;
  topic_id: string;
  number: string;
  title: string;
  overlay: string;
  unit_index: number;
  language_count: number;
  writing_count: number;
  speaking_count: number;
}
