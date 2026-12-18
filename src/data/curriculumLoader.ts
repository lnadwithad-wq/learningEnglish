/**
 * curriculumLoader.ts
 *
 * Loads curriculum JSON and Markdown files from /curriculum/ and normalizes
 * schema differences across all 23 topics (Batch 64) via feature detection.
 *
 * Key integration rules respected:
 *  - Dynamic essay/source resolution via Data/Source_Index.json
 *  - Exact-mask diffing for Recall items across all 23 topics
 *  - Optional Topic 13–23 collections (meaning_discrimination, reading_questions,
 *    intention_constructions, ielts_atlas/niche_atlas, knowledge_retrieval, bridge_tasks)
 *  - Batch 62–64 reading modes (contextual_reformulation criteria + prior-form illustration,
 *    source_model_reconstruction with optional hidden cues & preserved line breaks)
 */
import type {
  BridgeTaskItem,
  CompleteContextGroup,
  CraftSeedItem,
  CraftTask,
  FactualReference,
  GapSupplement,
  IntentionConstructionItem,
  KnowledgeRetrievalItem,
  LexicalContrastItem,
  MeaningDiscriminationItem,
  NormalizedTopicOverlay,
  NormalizedUnit,
  NounGrammarItem,
  PatternIndexItem,
  PersonalizedPrecisionExercise,
  ReadingQuestionItem,
  RewriteItem,
  SenseDistinctionItem,
  SharedGrammarTarget,
  SourceMiningItem,
  TopicMeta,
  TransferPracticeItem,
  TransferableCoreItem,
  UnitIndexEntry,
  WritingPrompt,
} from '../types/curriculum';

const BASE = `${import.meta.env.BASE_URL}curriculum`;

const jsonCache = new Map<string, Promise<unknown>>();
const textCache = new Map<string, Promise<string>>();
const overlayCache = new Map<string, Promise<NormalizedTopicOverlay>>();

interface SourceIndexRecord {
  id?: string;
  title?: string;
  url?: string | null;
  topic_id?: string;
  source_label?: string;
  source_key?: string;
}

interface SourceIndexData {
  records?: SourceIndexRecord[];
  reading_study_source_aliases?: Record<string, string>;
}

function formatSourceTitle(rawTitle: string): string {
  return rawTitle
    .replace(/,\s*supplied text.*$/i, '')
    .replace(/,\s*supplied overview.*$/i, '')
    .trim();
}

/**
 * Extracts the exact masked answer from a Recall item by diffing `example`
 * against `recallPrompt`. Handles leading/trailing unmasked articles or words
 * ("an o _ _ _ c _ _ _" -> "opportunity cost") across all 23 topics automatically.
 */
export function extractExpectedRecallAnswer(
  example?: string,
  recallPrompt?: string,
  surfaceAnswer?: string,
  fallbackTarget?: string
): { canonical: string; accepted: string[] } {
  const full = (surfaceAnswer || fallbackTarget || '').trim();
  const ex = (example || '').trim();
  const rp = (recallPrompt || '').trim();

  let exactMasked = full;
  if (ex && rp && rp.includes('_')) {
    let pre = 0;
    while (pre < ex.length && pre < rp.length && ex[pre] === rp[pre]) pre++;
    let suf = 0;
    while (
      suf < ex.length - pre &&
      suf < rp.length - pre &&
      ex[ex.length - 1 - suf] === rp[rp.length - 1 - suf]
    ) {
      suf++;
    }
    while (pre > 0 && /[A-Za-z0-9'-]/.test(ex[pre - 1])) pre--;
    let exEnd = ex.length - suf;
    while (exEnd < ex.length && /[A-Za-z0-9'-]/.test(ex[exEnd])) exEnd++;
    const candidate = ex.slice(pre, exEnd).trim();
    if (candidate && candidate.length <= Math.max(full.length + 12, 80)) {
      exactMasked = candidate;
    }
  }

  const seen = new Set<string>();
  const accepted: string[] = [];
  for (const val of [exactMasked, full, fallbackTarget || '']) {
    const trimmed = val.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      accepted.push(trimmed);
    }
  }

  return { canonical: exactMasked || full, accepted };
}

/**
 * Strips the redundant leading register label (already displayed in the register pill)
 * and splits remaining usage notes into clean separate lines.
 */
export function extractCleanNotes(rawText?: string, normalizedBubble?: string): string[] {
  if (!rawText) return [];
  let text = rawText.trim();
  if (!text || /^n\/a$/i.test(text)) return [];

  if (normalizedBubble) {
    const escaped = normalizedBubble.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`^${escaped}\\s*[;:,\\-–—]*\\s*`, 'i'), '');
  }

  const parts = text
    .split(/\s*;\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => {
      if (!normalizedBubble) return !/^(n\/a|a|a\/n|n)$/i.test(p);
      return p.toLowerCase() !== normalizedBubble.trim().toLowerCase();
    });

  return parts;
}

/**
 * Strips redundant raw construction tables and internal editorial boilerplate
 * from Section B markdown across all 23 topics so Prose Guide reads cleanly.
 */
export function cleanProseGuideMarkdown(rawMd: string): string {
  if (!rawMd) return '';
  const lines = rawMd.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let skipUntilNextMajorEssay = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();

    if (
      t.startsWith('Source studies are instructional notes.') ||
      t.startsWith('**Source-verification notice:**') ||
      t.startsWith('Format: source line |') ||
      t.startsWith('See D. Language Practice for the dedicated')
    ) {
      continue;
    }

    if (
      /^#{2,4}\s+.*source-located language/i.test(t) ||
      /^#{2,4}\s+Practice in Ball/i.test(t) ||
      /^#{2,4}\s+Source-located constructions/i.test(t)
    ) {
      skipUntilNextMajorEssay = true;
      continue;
    }

    if (skipUntilNextMajorEssay) {
      if (
        /^##\s+/.test(t) ||
        /^###\s+(Writing technique|Contrasting|Comparative|Reading\s+\d|0\d\.)/i.test(t)
      ) {
        skipUntilNextMajorEssay = false;
      } else {
        continue;
      }
    }

    if (t.startsWith('|')) continue;

    out.push(raw);
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function fetchJson<T>(relPath: string): Promise<T> {
  const clean = relPath.replace(/^\/+/, '');
  if (!jsonCache.has(clean)) {
    jsonCache.set(
      clean,
      fetch(`${BASE}/${clean}`).then((res) => {
        if (!res.ok) throw new Error(`Failed to load ${clean} (${res.status})`);
        return res.json();
      })
    );
  }
  return jsonCache.get(clean) as Promise<T>;
}

export async function fetchText(relPath: string): Promise<string> {
  const clean = relPath.replace(/^\/+/, '');
  if (!textCache.has(clean)) {
    textCache.set(
      clean,
      fetch(`${BASE}/${clean}`).then((res) => {
        if (!res.ok) return '';
        return res.text();
      })
    );
  }
  return textCache.get(clean)!;
}

let sourceIndexPromise: Promise<{
  byKey: Map<string, SourceIndexRecord>;
  aliases: Record<string, string>;
}> | null = null;

async function loadSourceLookup() {
  if (!sourceIndexPromise) {
    sourceIndexPromise = fetchJson<SourceIndexData>('Data/Source_Index.json')
      .then((data) => {
        const byKey = new Map<string, SourceIndexRecord>();
        for (const rec of data.records ?? []) {
          if (rec.source_key) byKey.set(rec.source_key, rec);
          if (rec.topic_id && rec.source_label) {
            const fallbackKey = `${rec.topic_id}:${rec.source_label}`;
            if (!byKey.has(fallbackKey)) byKey.set(fallbackKey, rec);
          }
        }
        return { byKey, aliases: data.reading_study_source_aliases ?? {} };
      })
      .catch(() => ({ byKey: new Map<string, SourceIndexRecord>(), aliases: {} }));
  }
  return sourceIndexPromise;
}

function resolveSourceRecord(
  topicId: string,
  sourceCode: string,
  lookup: { byKey: Map<string, SourceIndexRecord>; aliases: Record<string, string> }
): { label: string; url: string | null } {
  const aliasKey = `${topicId}:${sourceCode}`;
  const resolvedKey = lookup.aliases[aliasKey];
  const rec = (resolvedKey ? lookup.byKey.get(resolvedKey) : undefined) ?? lookup.byKey.get(aliasKey);
  return {
    label: rec?.title ? formatSourceTitle(rec.title) : sourceCode || 'Reading',
    url: rec?.url ?? null,
  };
}

export async function loadTopics(): Promise<TopicMeta[]> {
  return fetchJson<TopicMeta[]>('Data/Topics.json');
}

export async function loadUnitIndex(): Promise<UnitIndexEntry[]> {
  return fetchJson<UnitIndexEntry[]>('Data/Unit_Index.json');
}

export async function loadTransferPractice(): Promise<TransferPracticeItem[]> {
  return fetchJson<TransferPracticeItem[]>('Data/Transfer_Practice.json');
}

export async function loadCompleteContextIndex(): Promise<CompleteContextGroup[]> {
  return fetchJson<CompleteContextGroup[]>('Universal_Repertoire/Complete_Context_Index.json');
}

export async function loadTransferableCore(): Promise<TransferableCoreItem[]> {
  return fetchJson<TransferableCoreItem[]>('Universal_Repertoire/Curated_Transferable_Core.json');
}

export async function loadLexicalContrast(): Promise<LexicalContrastItem[]> {
  return fetchJson<LexicalContrastItem[]>('Universal_Repertoire/Lexical_Contrast_Bank.json');
}

export async function loadNounGrammar(): Promise<NounGrammarItem[]> {
  return fetchJson<NounGrammarItem[]>('Universal_Repertoire/Noun_Grammar_and_Countability.json');
}

export async function loadSenseDistinctions(): Promise<SenseDistinctionItem[]> {
  return fetchJson<SenseDistinctionItem[]>('Universal_Repertoire/Sense_Distinctions.json');
}

export async function loadSharedGrammar(): Promise<SharedGrammarTarget[]> {
  const raw = await fetchJson<{ grammar_targets: SharedGrammarTarget[] }>('Data/Shared_Grammar_Bank.json');
  return raw.grammar_targets ?? [];
}

export async function loadPatternIndex(): Promise<PatternIndexItem[]> {
  return fetchJson<PatternIndexItem[]>('Data/02_Pattern_Index.json');
}

export async function loadCraftSeeds(): Promise<CraftSeedItem[]> {
  const raw = await fetchJson<{ records: CraftSeedItem[] }>('Data/Craft_Registry_Seeds.json');
  return raw.records ?? [];
}

export async function loadPersonalizedPrecision(): Promise<PersonalizedPrecisionExercise[]> {
  const raw = await fetchJson<{ exercises: PersonalizedPrecisionExercise[] }>(
    'Universal_Repertoire/Personalized_Precision_Practice.json'
  );
  return raw.exercises ?? [];
}

export async function loadGapSupplements(): Promise<GapSupplement[]> {
  return fetchJson<GapSupplement[]>('Data/Targeted_Gap_Supplements.json');
}

function normalizeSourceMiningItem(
  item: Record<string, unknown>,
  topicId: string,
  lookup: { byKey: Map<string, SourceIndexRecord>; aliases: Record<string, string> }
): SourceMiningItem {
  const line = item.line != null ? `Line ${item.line}` : '';
  const locator = String(item.locator || line || '');
  const source = String(item.source || 'Reading');
  const resolved = resolveSourceRecord(topicId, source, lookup);

  return {
    id: String(item.id || ''),
    topic: item.topic ? String(item.topic) : undefined,
    source,
    sourceLabel: resolved.label,
    sourceUrl: resolved.url,
    locator,
    pattern: String(item.pattern || item.fragment || ''),
    functionText: String(item.function || item.analysis || ''),
    originalExample: String(item.original_example || item.example || ''),
    register: String(item.register || ''),
    directPracticeIds: Array.isArray(item.direct_practice_ids)
      ? item.direct_practice_ids.map(String)
      : [],
    verification: item.source_verification
      ? String(item.source_verification)
      : item.verification
      ? String(item.verification)
      : undefined,
  };
}

function extractMiningIds(rawRewrite: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  if (typeof rawRewrite.mining_id === 'string' && rawRewrite.mining_id) {
    ids.add(rawRewrite.mining_id);
  }
  if (Array.isArray(rawRewrite.mining_links)) {
    for (const entry of rawRewrite.mining_links) {
      if (typeof entry === 'string' && entry) {
        ids.add(entry);
      } else if (entry && typeof entry === 'object' && 'mining_id' in entry) {
        const mid = (entry as Record<string, unknown>).mining_id;
        if (typeof mid === 'string' && mid) ids.add(mid);
      }
    }
  }
  return Array.from(ids);
}

function normalizeSourceRewrite(item: Record<string, unknown>): RewriteItem {
  const linkedMiningIds = extractMiningIds(item);
  const taskKind = item.task_kind ? String(item.task_kind) : undefined;
  const answerKind = item.answer_kind ? String(item.answer_kind) : undefined;
  const subtype = item.subtype ? String(item.subtype) : undefined;

  return {
    id: String(item.id || ''),
    prompt: String(item.prompt || ''),
    cue: String(item.cue || ''),
    answer: String(item.answer || ''),
    type: item.type ? String(item.type) : undefined,
    note: item.note ? String(item.note) : undefined,
    mining_id: linkedMiningIds[0],
    linkedMiningIds,
    practiceStage: item.practice_stage ? String(item.practice_stage) : undefined,
    practice_stage: item.practice_stage ? String(item.practice_stage) : undefined,
    language_id: item.language_id ? String(item.language_id) : undefined,
    taskKind,
    subtype,
    answerKind,
    assessmentCriteria: Array.isArray(item.assessment_criteria)
      ? item.assessment_criteria.map(String)
      : undefined,
    referenceFormIllustration: item.reference_form_illustration
      ? String(item.reference_form_illustration)
      : undefined,
    scenario: item.scenario ? String(item.scenario) : undefined,
    sourceFrame: item.source_frame ? String(item.source_frame) : undefined,
    hideCueByDefault: taskKind === 'source_model_reconstruction',
  };
}

function normalizeCraft(
  unitRaw: Record<string, unknown>,
  unitId: string,
  unitNumber: string,
  topCraftMap: Map<string, Record<string, unknown>>
): CraftTask | undefined {
  const raw = (unitRaw.craft as Record<string, unknown> | undefined) ?? topCraftMap.get(unitNumber);
  if (!raw) return undefined;
  const prompt = String(raw.prompt || raw.task || raw.instruction || '');
  if (!prompt) return undefined;
  return {
    id: String(raw.id || `${unitId}-CRAFT`),
    unitNumber,
    operation: raw.operation ? String(raw.operation) : raw.technique ? String(raw.technique) : undefined,
    prompt,
    guidance: raw.guidance ? String(raw.guidance) : raw.note ? String(raw.note) : undefined,
  };
}

export async function loadTopicOverlay(meta: TopicMeta): Promise<NormalizedTopicOverlay> {
  if (!overlayCache.has(meta.topic_id)) {
    overlayCache.set(
      meta.topic_id,
      (async () => {
        const [raw, sourceLookup] = await Promise.all([
          fetchJson<Record<string, unknown>>(meta.overlay),
          loadSourceLookup(),
        ]);

        const topCraftMap = new Map<string, Record<string, unknown>>();
        if (Array.isArray(raw.craft_tasks)) {
          for (const ct of raw.craft_tasks as Record<string, unknown>[]) {
            const num = String(ct.unit ?? '').padStart(2, '0');
            if (num) topCraftMap.set(num, ct);
          }
        }

        const rawUnits = Array.isArray(raw.units) ? (raw.units as Record<string, unknown>[]) : [];
        const units: NormalizedUnit[] = rawUnits.map((u) => {
          const id = String(u.id || '');
          const number = String(u.number || '').padStart(2, '0');
          const refs = u.references;
          const referencesText = typeof refs === 'string' ? refs : '';
          const referenceIds = Array.isArray(refs) ? refs.map(String) : [];

          const precision = Array.isArray(u.precision)
            ? (u.precision as Record<string, unknown>[]).map((p) => {
                const ans = String(p.answer || '');
                const acc = Array.isArray(p.accepted_answers)
                  ? p.accepted_answers.map(String)
                  : ans
                      .split('/')
                      .map((s) => s.trim())
                      .filter(Boolean);
                return {
                  id: String(p.id || ''),
                  prompt: String(p.prompt || ''),
                  answer: ans,
                  note: p.note ? String(p.note) : undefined,
                  accepted_answers: acc.length ? acc : [ans],
                  responseFormat: p.response_format ? String(p.response_format) : undefined,
                };
              })
            : [];

          const knowledgeRetrieval: KnowledgeRetrievalItem[] = Array.isArray(u.knowledge_retrieval)
            ? (u.knowledge_retrieval as Record<string, unknown>[]).map((kr, idx) => ({
                id: String(kr.id || `${id}-KQ${idx + 1}`),
                prompt: String(kr.prompt || kr.question || ''),
                answer: String(kr.answer || kr.guidance || ''),
              }))
            : [];

          return {
            id,
            topicId: meta.topic_id,
            topicKey: meta.key,
            topicTitle: meta.title,
            number,
            title: String(u.title || ''),
            subdomain: u.subdomain ? String(u.subdomain) : undefined,
            referencesText,
            referenceIds,
            language: Array.isArray(u.language) ? (u.language as NormalizedUnit['language']) : [],
            matchingOptions: Array.isArray(u.matching_options)
              ? (u.matching_options as NormalizedUnit['matchingOptions'])
              : [],
            matchingKey:
              u.matching_key && typeof u.matching_key === 'object'
                ? (u.matching_key as Record<string, string>)
                : {},
            rewrites: Array.isArray(u.rewrites) ? (u.rewrites as RewriteItem[]) : [],
            precision,
            knowledge: String(u.knowledge || ''),
            argumentsText: String(u.arguments || ''),
            knowledgeRetrieval,
            bridge: u.bridge ? String(u.bridge) : undefined,
            craft: normalizeCraft(u, id, number, topCraftMap),
            writing: Array.isArray(u.writing) ? (u.writing as WritingPrompt[]) : [],
            speaking: Array.isArray(u.speaking)
              ? (u.speaking as NormalizedUnit['speaking'])
              : [],
          };
        });

        const sourceMining = Array.isArray(raw.source_mining)
          ? (raw.source_mining as Record<string, unknown>[]).map((m) =>
              normalizeSourceMiningItem(m, meta.topic_id, sourceLookup)
            )
          : [];

        const sourceRewrites = Array.isArray(raw.source_rewrites)
          ? (raw.source_rewrites as Record<string, unknown>[]).map(normalizeSourceRewrite)
          : [];

        const miningById = new Map(sourceMining.map((m) => [m.id, m]));
        for (const sr of sourceRewrites) {
          for (const mid of sr.linkedMiningIds || []) {
            const m = miningById.get(mid);
            if (m && !m.directPracticeIds.includes(sr.id)) {
              m.directPracticeIds.push(sr.id);
            }
          }
        }

        const additionalGrammarRewrites = Array.isArray(raw.additional_grammar_rewrites)
          ? (raw.additional_grammar_rewrites as RewriteItem[])
          : [];

        // Combine niche_question_atlas (03–12), niche_atlas (13–22), and ielts_atlas (18–23)
        const nicheCombined: WritingPrompt[] = [];
        for (const key of ['niche_question_atlas', 'niche_atlas', 'ielts_atlas'] as const) {
          if (Array.isArray(raw[key])) {
            for (const item of raw[key] as Record<string, unknown>[]) {
              nicheCombined.push({
                id: String(item.id || `${meta.topic_id}-${key}-${nicheCombined.length + 1}`),
                prompt: String(item.prompt || ''),
                theme: item.theme ? String(item.theme) : undefined,
                kind: item.kind ? String(item.kind) : undefined,
                argument_distinction: item.argument_distinction
                  ? String(item.argument_distinction)
                  : item.guidance
                  ? String(item.guidance)
                  : undefined,
                unit_id: item.unit_id ? String(item.unit_id) : undefined,
                unit_ids: Array.isArray(item.unit_ids) ? item.unit_ids.map(String) : undefined,
                optional_language_ids: Array.isArray(item.optional_language_ids)
                  ? item.optional_language_ids.map(String)
                  : undefined,
              });
            }
          }
        }

        // Meaning discrimination MCQs (Topics 13–23) — match by answer text, never letter index
        const meaningDiscrimination: MeaningDiscriminationItem[] = Array.isArray(
          raw.meaning_discrimination
        )
          ? (raw.meaning_discrimination as Record<string, unknown>[]).map((md, idx) => ({
              id: String(md.id || `${meta.topic_id}-SEM-${idx + 1}`),
              prompt: String(md.prompt || ''),
              options: Array.isArray(md.options) ? md.options.map(String) : [],
              answer: String(md.answer || ''),
              note: md.note ? String(md.note) : undefined,
            }))
          : [];

        // Reading comprehension questions (Topics 13–23)
        const readingQuestions: ReadingQuestionItem[] = Array.isArray(raw.reading_questions)
          ? (raw.reading_questions as Record<string, unknown>[]).map((rq, idx) => {
              const src = String(rq.source || '');
              const resolved = resolveSourceRecord(meta.topic_id, src, sourceLookup);
              return {
                id: String(rq.id || `${meta.topic_id}-READ-${idx + 1}`),
                source: src,
                sourceLabel: resolved.label,
                locator: rq.locator ? String(rq.locator) : undefined,
                prompt: String(rq.prompt || ''),
                answer: String(rq.answer || ''),
              };
            })
          : [];

        // Intention constructions + embedded rewrite (Topics 13–23)
        const intentionConstructions: IntentionConstructionItem[] = Array.isArray(
          raw.intention_constructions
        )
          ? (raw.intention_constructions as Record<string, unknown>[]).map((ic, idx) => {
              const rw = ic.rewrite as Record<string, unknown> | undefined;
              return {
                id: String(ic.id || `${meta.topic_id}-INT-${idx + 1}`),
                intention: String(ic.intention || ''),
                construction: String(ic.construction || ''),
                meaningConstraints: ic.meaning_constraints ? String(ic.meaning_constraints) : undefined,
                contrast: ic.contrast ? String(ic.contrast) : undefined,
                register: ic.register ? String(ic.register) : undefined,
                example: ic.example ? String(ic.example) : undefined,
                rewrite: rw
                  ? {
                      id: String(rw.id || `${ic.id}-RW`),
                      prompt: String(rw.prompt || ''),
                      cue: String(rw.cue || ''),
                      answer: String(rw.answer || ''),
                      note: rw.note ? String(rw.note) : undefined,
                    }
                  : undefined,
              };
            })
          : [];

        // Bridge tasks & Topic 20 rapid recall (Topics 19–23)
        const bridgeTasks: BridgeTaskItem[] = [];
        for (const key of ['priority_bridge', 'bridge_tasks', 'public_finance_rapid_recall'] as const) {
          if (Array.isArray(raw[key])) {
            for (const bt of raw[key] as Record<string, unknown>[]) {
              const prompt = String(bt.prompt || bt.question || '');
              if (!prompt) continue;
              const uIds = Array.isArray(bt.unit_ids)
                ? bt.unit_ids.map(String)
                : bt.unit_id
                ? [String(bt.unit_id)]
                : [];
              bridgeTasks.push({
                id: String(bt.id || `${meta.topic_id}-${key}-${bridgeTasks.length + 1}`),
                unitIds: uIds,
                prompt,
                answer: String(bt.answer || bt.guidance || ''),
                label: key === 'public_finance_rapid_recall' ? 'Rapid recall' : 'Bridge',
              });
            }
          }
        }

        const rawRefs = Array.isArray(raw.factual_references)
          ? raw.factual_references
          : Array.isArray(raw.references)
          ? raw.references
          : [];

        const factualReferences: FactualReference[] = (rawRefs as Record<string, unknown>[]).map(
          (r) => ({
            id: r.id ? String(r.id) : undefined,
            title: String(r.title || ''),
            url: r.url ? String(r.url) : undefined,
            scope: r.scope ? String(r.scope) : undefined,
            units: Array.isArray(r.units) ? r.units.map(String) : undefined,
          })
        );

        const newModelsPath = meta.models || `Data/${meta.key}_V4_Expansion/models.md`;

        return {
          topicId: meta.topic_id,
          meta,
          units,
          sourceMining,
          sourceRewrites,
          additionalGrammarRewrites,
          nicheQuestionAtlas: nicheCombined,
          meaningDiscrimination,
          readingQuestions,
          intentionConstructions,
          bridgeTasks,
          factualReferences,
          newModelsFile: newModelsPath,
          spokenModelsMarkdown:
            typeof raw.spoken_models_markdown === 'string' ? raw.spoken_models_markdown : undefined,
        };
      })()
    );
  }
  return overlayCache.get(meta.topic_id)!;
}

export async function loadTopicSectionMarkdown(
  meta: TopicMeta,
  section: 'A' | 'B' | 'C' | 'D' | 'E' | 'F'
): Promise<string> {
  const path = meta.sections[section];
  if (!path) return '';
  return fetchText(path);
}

export async function loadTopicModelsMarkdown(meta: TopicMeta): Promise<string> {
  const path = meta.models || `Data/${meta.key}_V4_Expansion/models.md`;
  return fetchText(path);
}
