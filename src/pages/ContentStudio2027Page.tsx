/**
 * ContentStudio2027Page.tsx
 *
 * Phase 2 of 2027 Lab — Full Track A (Part 1) Content Studio Pipeline:
 *  1. Paste or dictate any SP1 / SP2 / SP3 / WT2 text + select target vocabulary chips
 *  2. Conservative Proofreader (Grammarly-basic, never upgrades your voice/vocab)
 *  3. Auto-Chunker (4 logical chunks for SP2 or paragraph blocks for WT2, with live Merge/Split)
 *  4. Universal Vocabulary Enrichment (Oxford/CEFR/US+UK IPA/3 examples + Dynamic Taxonomy)
 *     -> renders directly in LabVocabCarousel & saves deduplicated by canonical_key
 *  5. JS-Safe Exercise Generator -> live Dashed Drag-and-Drop, Mic Drill, Missing Word,
 *     Grammar Cloze, and Context Transfer cards!
 *
 * Every Gemini step uses our root-level `runGradingJob` with the running bear 🐻 bar
 * (sage-green for Writing, blush-pink for Speaking).
 */
import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  Merge,
  Plus,
  Scissors,
  Sparkles,
  Tag,
  Wand2,
  X,
} from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  loadTaxonomyNodes,
  saveTaxonomyNodes,
  type TaxonomyNode,
} from '../data/taxonomy2027';
import {
  runAutoChunker,
  runConservativeProofreader,
  runJsSafeExerciseGenerator,
  runUniversalVocabEnricherBatch,
  type EnrichedVocabItem,
  type JsSafeExercisePack,
  type ProofreadResult,
  type StudioChunk,
} from '../utils/studioPipeline2027';
import { BearProgressBar } from '../components/BearProgressBar';
import { DictateButton } from '../components/DictateButton';
import {
  LabVocabCarousel,
  type LabVocabCardItem,
} from '../components/lab2027/LabVocabCarousel';
import { LabDragDropCard } from '../components/lab2027/LabDragDropCard';
import { LabMicDrillCard } from '../components/lab2027/LabMicDrillCard';
import {
  buildDragDropFromPack,
  LabContextTransferCard,
  LabGrammarClozeCard,
  LabMissingWordCard,
} from '../components/lab2027/LabMissingAndClozeCards';
import { playCorrect, playPop } from '../utils/soundEngine';

const SAMPLE_SP1 = {
  mode: 'speaking' as const,
  contentType: 'sp1_short' as const,
  title: 'Art, drawing and galleries',
  text: "Honestly, I've been teaching myself to paint lately, so I've come to appreciate art born out of human creativity. Good art can be prohibitively expensive, though, so I'd want to settle on an aesthetic first before buying anything for my apartment.",
  vocab: ['prohibitively expensive', 'settle on', 'born out of'],
};

const SAMPLE_SP2 = {
  mode: 'speaking' as const,
  contentType: 'sp2_script' as const,
  title: 'Describe a famous person in your local area (Tăng Duy Tân)',
  text: "When I first saw this prompt, I immediately thought of Tăng Duy Tân, a singer-songwriter who has consistently topped the charts in Vietnam. He actually has a relative who has a successful career in music, yet instead of coasting on that connection, he worked his way up from nothing and started releasing one hit after another. What really stands out about him, though, is how grounded he is. He still goes back to do physically demanding charity work in his hometown under the scorching sun, without anything flashy. Honestly, I really look up to him because even after managing to make it big from a humble background, he never lost sight of where he came from.",
  vocab: ['worked his way up', 'grounded', 'make it big', 'lost sight of', 'look up to'],
};

const SAMPLE_WT2 = {
  mode: 'writing' as const,
  contentType: 'wt2_essay' as const,
  title: 'Should governments fund space exploration?',
  text: "Although deep-space missions demand substantial public expenditure, dismissing them purely on the grounds of opportunity cost overlooks their long-term payoff. Historically, sustained scientific investment has yielded durable dividends across telecommunications, satellite weather monitoring, and medical imaging. Rather than imposing a moratorium on exploratory research, policymakers should form a coalition between public agencies and private innovators so that costs are shared transparently without eroding public trust.",
  vocab: ['public expenditure', 'opportunity cost', 'imposing a moratorium', 'form a coalition'],
};

function countWords(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export function ContentStudio2027Page() {
  const { snapshot, upsertCustomVocab, activeGradingJobs, runGradingJob, showToast } = useLearner();

  // Mode & Input state
  const [skillMode, setSkillMode] = useState<'speaking' | 'writing'>('speaking');
  const [contentType, setContentType] = useState<'sp1_short' | 'sp2_script' | 'wt2_essay'>('sp1_short');
  const [promptTitle, setPromptTitle] = useState(SAMPLE_SP1.title);
  const [draftText, setDraftText] = useState(SAMPLE_SP1.text);
  const [targetVocab, setTargetVocab] = useState<string[]>(SAMPLE_SP1.vocab);
  const [vocabChipInput, setVocabChipInput] = useState('');

  // Dynamic Taxonomy state
  const [taxonomy, setTaxonomy] = useState<TaxonomyNode[]>(loadTaxonomyNodes);
  const [showTaxonomyDrawer, setShowTaxonomyDrawer] = useState(false);
  const [newTopicName, setNewTopicName] = useState('');
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [editingTopicName, setEditingTopicName] = useState('');

  // Pipeline outputs
  const [proofResult, setProofResult] = useState<ProofreadResult | null>(null);
  const [chunks, setChunks] = useState<StudioChunk[]>([]);
  const [selectedChunkId, setSelectedChunkId] = useState<number | null>(null);
  const [enrichedVocab, setEnrichedVocab] = useState<EnrichedVocabItem[]>([]);
  const [exercisePack, setExercisePack] = useState<JsSafeExercisePack | null>(null);
  const [studioError, setStudioError] = useState<string | null>(null);

  const proofJobId = 'lab2027:proofread';
  const chunkJobId = 'lab2027:chunker';
  const enrichJobId = 'lab2027:enrich';
  const exJobId = 'lab2027:exercises';

  const proofJob = activeGradingJobs.find((j) => j.id === proofJobId);
  const chunkJob = activeGradingJobs.find((j) => j.id === chunkJobId);
  const enrichJob = activeGradingJobs.find((j) => j.id === enrichJobId);
  const exJob = activeGradingJobs.find((j) => j.id === exJobId);

  const taxonomyById = useMemo(
    () => new Map(taxonomy.map((t) => [t.id, t])),
    [taxonomy]
  );

  const loadSample = (sample: typeof SAMPLE_SP1 | typeof SAMPLE_SP2 | typeof SAMPLE_WT2) => {
    setSkillMode(sample.mode);
    setContentType(sample.contentType);
    setPromptTitle(sample.title);
    setDraftText(sample.text);
    setTargetVocab(sample.vocab);
    setProofResult(null);
    setChunks([]);
    setSelectedChunkId(null);
    setEnrichedVocab([]);
    setExercisePack(null);
    setStudioError(null);
    playPop();
  };

  const addTargetChip = () => {
    const pieces = vocabChipInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    setTargetVocab((prev) => {
      const existing = new Set(prev.map((x) => x.toLowerCase()));
      const next = [...prev];
      for (const p of pieces) {
        if (!existing.has(p.toLowerCase())) {
          next.push(p);
          existing.add(p.toLowerCase());
        }
      }
      return next;
    });
    setVocabChipInput('');
  };

  const addTaxonomyTopic = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const exists = taxonomy.some((t) => t.name.toLowerCase() === clean.toLowerCase());
    if (exists) {
      showToast(`"${clean}" is already in your Taxonomy`);
      return;
    }
    const nextNum =
      taxonomy.filter((t) => t.id.startsWith('T')).length + 1;
    const newNode: TaxonomyNode = {
      id: `T${String(nextNum).padStart(2, '0')}`,
      name: clean,
      subThemes: 'Custom topic',
      scope: 'custom',
    };
    const updated = [...taxonomy, newNode];
    setTaxonomy(updated);
    saveTaxonomyNodes(updated);
    setNewTopicName('');
    playCorrect();
    showToast(`Added "${clean}" (${newNode.id}) to Taxonomy`);
  };

  const commitRenameTopic = (id: string) => {
    const clean = editingTopicName.trim();
    if (!clean) {
      setEditingTopicId(null);
      return;
    }
    const updated = taxonomy.map((t) => (t.id === id ? { ...t, name: clean } : t));
    setTaxonomy(updated);
    saveTaxonomyNodes(updated);
    setEditingTopicId(null);
    showToast('Topic renamed safely across all linked records');
  };

  // ---- PIPELINE STEP 1: CONSERVATIVE PROOFREADER ----
  const handleProofread = async () => {
    if (!draftText.trim()) return;
    setStudioError(null);
    try {
      const res = await runGradingJob(
        proofJobId,
        skillMode,
        'Proofreading (voice-safe)...',
        () => runConservativeProofreader(draftText, skillMode)
      );
      setProofResult(res);
      if (!res.had_changes) {
        playCorrect();
        showToast('Clean text — zero mechanical errors found');
      }
    } catch (e) {
      setStudioError(String(e instanceof Error ? e.message : e));
    }
  };

  // ---- PIPELINE STEP 2: AUTO-CHUNKER ----
  const handleAutoChunk = async () => {
    if (!draftText.trim()) return;
    setStudioError(null);
    const chunkMode =
      contentType === 'wt2_essay' ? 'wt2_essay' : 'sp2_script';
    try {
      const res = await runGradingJob(
        chunkJobId,
        skillMode,
        'Auto-chunking into study parts...',
        () =>
          runAutoChunker({
            mode: chunkMode,
            promptTitle,
            fullText: draftText,
            targetLanguage: targetVocab,
          })
      );
      setChunks(res.chunks || []);
      setSelectedChunkId(res.chunks?.[0]?.chunk_id ?? null);
      playCorrect();
      showToast(`Segmented into ${res.chunks.length} study chunks`);
    } catch (e) {
      setStudioError(String(e instanceof Error ? e.message : e));
    }
  };

  const mergeChunkWithNext = (idx: number) => {
    if (idx < 0 || idx >= chunks.length - 1) return;
    const a = chunks[idx];
    const b = chunks[idx + 1];
    const mergedText = `${a.text.trim()} ${b.text.trim()}`;
    const mergedVocab = Array.from(
      new Set([...a.matched_target_language, ...b.matched_target_language])
    );
    const next = [
      ...chunks.slice(0, idx),
      {
        chunk_id: a.chunk_id,
        cue_title: `${a.cue_title} & ${b.cue_title}`.slice(0, 60),
        word_count: countWords(mergedText),
        text: mergedText,
        matched_target_language: mergedVocab,
      },
      ...chunks.slice(idx + 2),
    ].map((c, i) => ({ ...c, chunk_id: i + 1 }));
    setChunks(next);
    setSelectedChunkId(next[idx]?.chunk_id ?? 1);
    playPop();
  };

  const splitChunkAtMidpoint = (idx: number) => {
    const c = chunks[idx];
    if (!c) return;
    const sents = c.text.split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sents.length < 2) {
      showToast('Need at least 2 sentences in a chunk to split');
      return;
    }
    const mid = Math.ceil(sents.length / 2);
    const leftText = sents.slice(0, mid).join(' ');
    const rightText = sents.slice(mid).join(' ');
    const matchIn = (txt: string) =>
      targetVocab.filter((v) => txt.toLowerCase().includes(v.toLowerCase()));
    const next = [
      ...chunks.slice(0, idx),
      {
        chunk_id: c.chunk_id,
        cue_title: `${c.cue_title} (Part A)`,
        word_count: countWords(leftText),
        text: leftText,
        matched_target_language: matchIn(leftText),
      },
      {
        chunk_id: c.chunk_id + 1,
        cue_title: `${c.cue_title} (Part B)`,
        word_count: countWords(rightText),
        text: rightText,
        matched_target_language: matchIn(rightText),
      },
      ...chunks.slice(idx + 1),
    ].map((ch, i) => ({ ...ch, chunk_id: i + 1 }));
    setChunks(next);
    playPop();
  };

  // ---- PIPELINE STEP 3: UNIVERSAL VOCAB ENRICHMENT ----
  const handleEnrichVocab = async () => {
    if (targetVocab.length === 0) {
      showToast('Add at least 1 target vocabulary item first');
      return;
    }
    setStudioError(null);
    try {
      const items = await runGradingJob(
        enrichJobId,
        skillMode,
        `Enriching ${targetVocab.length} vocab items...`,
        () =>
          runUniversalVocabEnricherBatch({
            terms: targetVocab,
            sourceContext: `${promptTitle}: ${draftText.slice(0, 400)}`,
            taxonomyNodes: taxonomy,
          })
      );
      setEnrichedVocab(items);
      playCorrect();
      showToast(`Enriched ${items.length} vocabulary cards`);
    } catch (e) {
      setStudioError(String(e instanceof Error ? e.message : e));
    }
  };

  // Convert EnrichedVocabItem -> LabVocabCardItem for Phase 1 Flip Carousel!
  const carouselItems: LabVocabCardItem[] = useMemo(
    () =>
      enrichedVocab.map((ev, i) => ({
        id: `enriched-${ev.canonical_key}-${i}`,
        term: ev.display_term,
        cefr: ev.cefr_level,
        pos: `${ev.pos} (${ev.phrase_type.replace(/_/g, ' ')})`,
        register: ev.register.replace(/_/g, ' '),
        ipaUk: ev.ipa_uk,
        ipaUs: ev.ipa_us,
        meaning: ev.meaning_en,
        collocations: ev.collocations,
        examples: ev.examples.map((ex) => ex.sentence),
        topicLabel: ev.topic_ids
          .map((id) => taxonomyById.get(id)?.name || id)
          .join(', '),
      })),
    [enrichedVocab, taxonomyById]
  );

  const savedEnrichedIds = useMemo(() => {
    const existingKeys = new Set(
      (snapshot.customVocab || [])
        .filter((cv) => cv.skill === skillMode)
        .map((cv) => cv.term.toLowerCase().trim())
    );
    return new Set(
      carouselItems
        .filter((c) => existingKeys.has(c.term.toLowerCase().trim()))
        .map((c) => c.id)
    );
  }, [snapshot.customVocab, skillMode, carouselItems]);

  const saveEnrichedToInventory = async (ev: EnrichedVocabItem) => {
    const canonical = ev.canonical_key.toLowerCase().trim();
    const existing = (snapshot.customVocab || []).find(
      (c) => c.skill === skillMode && c.term.toLowerCase().trim() === canonical
    );
    const id = existing?.id ?? `cv:2027:${skillMode}:${canonical.replace(/[^a-z0-9]+/g, '-')}`;
    await upsertCustomVocab({
      id,
      term: ev.display_term,
      phonetic: ev.ipa_us,
      senses: [
        {
          part_of_speech: ev.pos,
          register: ev.register.replace(/_/g, ' '),
          meaning: ev.meaning_en,
          example: ev.examples[0]?.sentence || '',
          collocations: ev.collocations,
        },
      ],
      personalNote: [
        `${ev.cefr_level} · ${ev.connotation}`,
        ev.meaning_vi ? `VI: ${ev.meaning_vi}` : '',
        ev.usage_notes,
      ]
        .filter(Boolean)
        .join(' — '),
      skill: skillMode,
      contextLabel: promptTitle || '2027 Studio',
    });
  };

  // ---- PIPELINE STEP 4: JS-SAFE EXERCISE GENERATOR ----
  const handleGenerateExercises = async (sourceChunk?: StudioChunk) => {
    const textToUse = sourceChunk ? sourceChunk.text : draftText;
    const vocabToUse =
      sourceChunk && sourceChunk.matched_target_language.length > 0
        ? sourceChunk.matched_target_language
        : targetVocab;
    if (!textToUse.trim()) return;
    setStudioError(null);
    try {
      const pack = await runGradingJob(
        exJobId,
        skillMode,
        'Generating JS-safe exercises...',
        () =>
          runJsSafeExerciseGenerator({
            unitId: sourceChunk ? `studio_chunk_${sourceChunk.chunk_id}` : 'studio_full',
            mode: skillMode,
            text: textToUse,
            targetLanguage: vocabToUse,
          })
      );
      setExercisePack(pack);
      playCorrect();
      showToast('Exercises ready!');
    } catch (e) {
      setStudioError(String(e instanceof Error ? e.message : e));
    }
  };

  const generatedDnd = useMemo(
    () => (exercisePack ? buildDragDropFromPack(exercisePack) : null),
    [exercisePack]
  );

  const suggestedNewTopics = useMemo(
    () =>
      Array.from(
        new Set(
          enrichedVocab
            .map((e) => e.suggested_new_topic)
            .filter((x): x is string => Boolean(x && x.trim()))
        )
      ),
    [enrichedVocab]
  );

  return (
    <div
      className={`page-content wide stack-lg ${
        skillMode === 'speaking' ? 'lab-mode-speaking' : 'lab-mode-writing'
      }`}
    >
      {/* Header + Mode Switcher */}
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="row" style={{ gap: 7 }}>
            <Wand2 size={14} style={{ color: 'var(--lab-accent)' }} />
            <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
              2027 Lab · Phase 2
            </span>
          </div>
          <h1 style={{ marginTop: 4 }}>Content Studio</h1>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 3 }}>
            Proofread → Auto-Chunk → Enrich Vocab (Oxford/CEFR) → Generate JS-Safe Drills.
          </p>
        </div>

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="segmented">
            <button
              type="button"
              className={skillMode === 'speaking' ? 'active' : ''}
              onClick={() => {
                setSkillMode('speaking');
                if (contentType === 'wt2_essay') setContentType('sp1_short');
              }}
            >
              Speaking (Pink)
            </button>
            <button
              type="button"
              className={skillMode === 'writing' ? 'active' : ''}
              onClick={() => {
                setSkillMode('writing');
                setContentType('wt2_essay');
              }}
            >
              Writing (Green)
            </button>
          </div>
        </div>
      </div>

      {/* Quick Sample Bar + Dynamic Taxonomy Toggle */}
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
            Load sample:
          </span>
          <button type="button" className="ghost" style={{ fontSize: 12 }} onClick={() => loadSample(SAMPLE_SP1)}>
            SP1 Art
          </button>
          <button type="button" className="ghost" style={{ fontSize: 12 }} onClick={() => loadSample(SAMPLE_SP2)}>
            SP2 Tăng Duy Tân
          </button>
          <button type="button" className="ghost" style={{ fontSize: 12 }} onClick={() => loadSample(SAMPLE_WT2)}>
            WT2 Space Funding
          </button>
        </div>

        <button
          type="button"
          className="ghost"
          style={{ fontSize: 12.5 }}
          onClick={() => setShowTaxonomyDrawer((v) => !v)}
        >
          <Tag size={14} />
          Dynamic Taxonomy ({taxonomy.filter((t) => t.scope === 'macro_shared' || t.scope === 'custom').length})
          {showTaxonomyDrawer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {/* Collapsible Dynamic Taxonomy Editor (Guide 3) */}
      {showTaxonomyDrawer && (
        <div className="lab-dnd-card stack-sm">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <strong style={{ fontSize: 15 }}>Editable Macro-Topic Taxonomy</strong>
              <p className="muted" style={{ fontSize: 12 }}>
                Injected live into Gemini prompts. Renaming a topic preserves its immutable ID (`T01`, `T02`...).
              </p>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <input
                type="text"
                value={newTopicName}
                onChange={(e) => setNewTopicName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addTaxonomyTopic(newTopicName);
                }}
                placeholder="Add new topic (e.g. Bioethics)..."
                style={{ width: 210, fontSize: 13 }}
              />
              <button
                type="button"
                className="primary"
                style={{ background: 'var(--lab-accent)', borderColor: 'var(--lab-accent)' }}
                disabled={!newTopicName.trim()}
                onClick={() => addTaxonomyTopic(newTopicName)}
              >
                <Plus size={14} />
                Add
              </button>
            </div>
          </div>

          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {taxonomy
              .filter((t) => t.scope === 'macro_shared' || t.scope === 'custom')
              .map((t) =>
                editingTopicId === t.id ? (
                  <div key={t.id} className="row" style={{ gap: 4 }}>
                    <input
                      type="text"
                      value={editingTopicName}
                      onChange={(e) => setEditingTopicName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRenameTopic(t.id);
                        if (e.key === 'Escape') setEditingTopicId(null);
                      }}
                      style={{ width: 170, padding: '3px 8px', fontSize: 12 }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: 4 }}
                      onClick={() => commitRenameTopic(t.id)}
                    >
                      <Check size={13} />
                    </button>
                  </div>
                ) : (
                  <button
                    key={t.id}
                    type="button"
                    className="lab-tag-pill"
                    style={{ border: 'none', cursor: 'pointer' }}
                    title="Click to rename topic"
                    onClick={() => {
                      setEditingTopicId(t.id);
                      setEditingTopicName(t.name);
                    }}
                  >
                    <span style={{ opacity: 0.65 }}>{t.id}</span>
                    <span>{t.name}</span>
                  </button>
                )
              )}
          </div>
        </div>
      )}

      {studioError && (
        <div
          className="card-flat"
          style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13 }}
        >
          {studioError}
        </div>
      )}

      {/* STEP 1: INPUT DRAFT & TARGET VOCABULARY */}
      <section className="lab-dnd-card stack-md">
        <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
            1. Your Text & Target Vocabulary
          </span>
          <div className="row" style={{ gap: 8 }}>
            <div className="segmented">
              <button
                type="button"
                className={contentType === 'sp1_short' ? 'active' : ''}
                onClick={() => {
                  setContentType('sp1_short');
                  setSkillMode('speaking');
                }}
              >
                SP1 / Short
              </button>
              <button
                type="button"
                className={contentType === 'sp2_script' ? 'active' : ''}
                onClick={() => {
                  setContentType('sp2_script');
                  setSkillMode('speaking');
                }}
              >
                SP2 Long Turn
              </button>
              <button
                type="button"
                className={contentType === 'wt2_essay' ? 'active' : ''}
                onClick={() => {
                  setContentType('wt2_essay');
                  setSkillMode('writing');
                }}
              >
                WT2 Essay / Reading
              </button>
            </div>
            <span className="muted" style={{ fontSize: 12 }}>
              {countWords(draftText)} words
            </span>
          </div>
        </div>

        <input
          type="text"
          value={promptTitle}
          onChange={(e) => setPromptTitle(e.target.value)}
          placeholder="Prompt title or topic..."
          style={{ width: '100%' }}
        />

        <textarea
          rows={5}
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          placeholder="Paste or dictate your prepared answer, SP2 script, or WT2 paragraph..."
          style={{
            width: '100%',
            lineHeight: 1.65,
            borderStyle: 'dashed',
            borderColor: 'var(--lab-accent-dash)',
          }}
        />

        {/* Target Vocab Chips */}
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Target language bubbles (locked in Drag & Drop + enriched by Oxford/CEFR)
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {targetVocab.map((v) => (
              <span key={v} className="lab-tag-pill">
                <span>{v}</span>
                <button
                  type="button"
                  className="ghost"
                  style={{ padding: 0, minHeight: 'auto', color: 'inherit' }}
                  onClick={() => setTargetVocab((prev) => prev.filter((x) => x !== v))}
                  aria-label={`Remove ${v}`}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              value={vocabChipInput}
              onChange={(e) => setVocabChipInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addTargetChip();
                }
              }}
              placeholder="Add target phrase (press Enter or separate with commas)..."
              style={{ flex: 1, minWidth: 220 }}
            />
            <button type="button" className="ghost" onClick={addTargetChip}>
              <Plus size={14} />
              Add bubble
            </button>
            <DictateButton
              onTranscriptCommit={(chunk) =>
                setDraftText((p) => (p.trim() ? `${p.trim()} ${chunk}` : chunk))
              }
            />
          </div>
        </div>

        {/* Action Pipeline Buttons */}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
          <button
            type="button"
            disabled={!draftText.trim() || Boolean(proofJob && !proofJob.done)}
            onClick={handleProofread}
          >
            <Check size={14} />
            1. Conservative Proofread
          </button>

          <button
            type="button"
            disabled={!draftText.trim() || Boolean(chunkJob && !chunkJob.done)}
            onClick={handleAutoChunk}
          >
            <Scissors size={14} />
            2. Auto-Chunk
          </button>

          <button
            type="button"
            disabled={targetVocab.length === 0 || Boolean(enrichJob && !enrichJob.done)}
            onClick={handleEnrichVocab}
          >
            <Sparkles size={14} />
            3. Enrich Vocab
          </button>

          <button
            type="button"
            className="primary"
            style={{ background: 'var(--lab-accent)', borderColor: 'var(--lab-accent)' }}
            disabled={!draftText.trim() || Boolean(exJob && !exJob.done)}
            onClick={() => handleGenerateExercises()}
          >
            <Layers size={14} />
            4. Generate Exercises
          </button>
        </div>

        {/* Running Bear Bars for any active studio step */}
        {proofJob && (
          <BearProgressBar
            kind={skillMode}
            progress={proofJob.progress}
            label={proofJob.label}
            done={proofJob.done}
          />
        )}
        {chunkJob && (
          <BearProgressBar
            kind={skillMode}
            progress={chunkJob.progress}
            label={chunkJob.label}
            done={chunkJob.done}
          />
        )}
        {enrichJob && (
          <BearProgressBar
            kind={skillMode}
            progress={enrichJob.progress}
            label={enrichJob.label}
            done={enrichJob.done}
          />
        )}
        {exJob && (
          <BearProgressBar
            kind={skillMode}
            progress={exJob.progress}
            label={exJob.label}
            done={exJob.done}
          />
        )}
      </section>

      {/* STEP 2 OUTPUT: CONSERVATIVE PROOFREADER */}
      {proofResult && (
        <section className="lab-dnd-card stack-sm">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                Conservative Proofreader (Voice Preserved)
              </span>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {proofResult.had_changes
                  ? `${proofResult.edits.length} mechanical fix${proofResult.edits.length === 1 ? '' : 'es'} suggested — vocabulary and style untouched.`
                  : 'Zero mechanical errors detected! Your text is ready as-is.'}
              </p>
            </div>
            {proofResult.had_changes && (
              <button
                type="button"
                className="primary"
                style={{ background: 'var(--lab-accent)', borderColor: 'var(--lab-accent)' }}
                onClick={() => {
                  setDraftText(proofResult.cleaned_text);
                  setProofResult(null);
                  playCorrect();
                  showToast('Applied cleaned text');
                }}
              >
                <Check size={14} />
                Apply cleaned text
              </button>
            )}
          </div>

          {proofResult.edits.length > 0 && (
            <div className="stack-xs">
              {proofResult.edits.map((ed, i) => (
                <div key={i} className="lab-dnd-row" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                  <span className="lab-tag-pill" style={{ marginRight: 8 }}>
                    {ed.type}
                  </span>
                  <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>{ed.original}</span>
                  <span style={{ margin: '0 6px' }}>→</span>
                  <strong style={{ color: 'var(--lab-accent-ink)' }}>{ed.corrected}</strong>
                  <span className="muted" style={{ marginLeft: 8 }}>
                    ({ed.reason})
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* STEP 3 OUTPUT: EDITABLE AUTO-CHUNKS */}
      {chunks.length > 0 && (
        <section className="lab-dnd-card stack-md">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                Auto-Chunker Preview ({chunks.length} parts)
              </span>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                Edit cue titles, merge/split chunks, or generate drills for any single chunk.
              </p>
            </div>
          </div>

          <div className="stack-sm">
            {chunks.map((c, idx) => (
              <div
                key={c.chunk_id}
                className="lab-dnd-row stack-xs"
                style={{
                  borderColor:
                    selectedChunkId === c.chunk_id
                      ? 'var(--lab-accent-border)'
                      : 'rgba(62,39,35,0.08)',
                }}
              >
                <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div className="row" style={{ gap: 8, flex: 1, minWidth: 220 }}>
                    <span className="lab-tag-pill">Part {c.chunk_id}</span>
                    <input
                      type="text"
                      value={c.cue_title}
                      onChange={(e) =>
                        setChunks((prev) =>
                          prev.map((x) =>
                            x.chunk_id === c.chunk_id ? { ...x, cue_title: e.target.value } : x
                          )
                        )
                      }
                      style={{ flex: 1, padding: '4px 9px', fontSize: 13.5, fontWeight: 600 }}
                    />
                    <span className="muted" style={{ fontSize: 12 }}>
                      {c.word_count}w
                    </span>
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: '4px 8px', fontSize: 12 }}
                      onClick={() => splitChunkAtMidpoint(idx)}
                      title="Split chunk at sentence boundary"
                    >
                      <Scissors size={13} />
                      Split
                    </button>
                    {idx < chunks.length - 1 && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        onClick={() => mergeChunkWithNext(idx)}
                        title="Merge with next chunk"
                      >
                        <Merge size={13} />
                        Merge next
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      style={{
                        padding: '4px 10px',
                        fontSize: 12,
                        color: 'var(--lab-accent-ink)',
                        fontWeight: 600,
                      }}
                      onClick={() => {
                        setSelectedChunkId(c.chunk_id);
                        handleGenerateExercises(c);
                      }}
                    >
                      <Layers size={13} />
                      Drill this part
                    </button>
                  </div>
                </div>

                <p style={{ fontSize: 14, lineHeight: 1.65 }}>{c.text}</p>

                {c.matched_target_language.length > 0 && (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {c.matched_target_language.map((v) => (
                      <span key={v} className="lab-colloc-pill">
                        {v}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* STEP 4 OUTPUT: UNIVERSAL VOCAB ENRICHMENT IN PHASE 1 FLIP CAROUSEL */}
      {carouselItems.length > 0 && (
        <section className="stack-md">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                Universal Vocabulary Enrichment (Oxford / Cambridge / CEFR)
              </span>
              <p className="muted" style={{ fontSize: 12.5 }}>
                Deduplicated by canonical key — click Add to Deck on any card or save all at once.
              </p>
            </div>
            <button
              type="button"
              className="primary"
              style={{ background: 'var(--lab-accent)', borderColor: 'var(--lab-accent)' }}
              onClick={async () => {
                for (const ev of enrichedVocab) {
                  await saveEnrichedToInventory(ev);
                }
                playCorrect();
                showToast(
                  `Saved ${enrichedVocab.length} items to ${
                    skillMode === 'speaking' ? 'Speaking' : 'Writing'
                  } vocabulary & Review`
                );
              }}
            >
              <Check size={14} />
              Save all to {skillMode === 'speaking' ? 'Speaking' : 'Writing'} Deck
            </button>
          </div>

          {suggestedNewTopics.length > 0 && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: 12.5 }}>
                Gemini suggested new topic:
              </span>
              {suggestedNewTopics.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  className="lab-tag-pill"
                  style={{ border: '1px dashed var(--lab-accent-dash)', cursor: 'pointer' }}
                  onClick={() => addTaxonomyTopic(topic)}
                >
                  <Plus size={12} />
                  Add "{topic}" to Taxonomy
                </button>
              ))}
            </div>
          )}

          <LabVocabCarousel
            listName={promptTitle || 'Enriched Studio Deck'}
            items={carouselItems}
            savedIds={savedEnrichedIds}
            onSaveToDeck={async (card) => {
              const ev = enrichedVocab.find(
                (x) => x.display_term.toLowerCase() === card.term.toLowerCase()
              );
              if (!ev) return;
              await saveEnrichedToInventory(ev);
              playCorrect();
              showToast(`Saved "${ev.display_term}" to Deck & Review`);
            }}
          />
        </section>
      )}

      {/* STEP 5 OUTPUT: LIVE JS-SAFE GENERATED EXERCISES */}
      {exercisePack && (
        <section className="stack-lg">
          <div className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
            Generated JS-Safe Exercise Pack
          </div>

          {generatedDnd && <LabDragDropCard data={generatedDnd} />}

          {carouselItems.length > 0 && (
            <LabMicDrillCard
              items={carouselItems.map((c) => ({
                id: c.id,
                term: c.term,
                ipaUs: c.ipaUs,
                meaning: c.meaning,
                example: c.examples[0] || '',
              }))}
            />
          )}

          <LabMissingWordCard items={exercisePack.missing_word} />
          <LabGrammarClozeCard items={exercisePack.grammar_cloze} />
          <LabContextTransferCard items={exercisePack.context_transfer} />
        </section>
      )}
    </div>
  );
}
