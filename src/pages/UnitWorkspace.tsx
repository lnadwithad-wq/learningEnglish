import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  Lock,
  NotebookPen,
  Pause,
  PenLine,
  Play,
  Save,
} from 'lucide-react';
import {
  extractCleanNotes,
  extractExpectedRecallAnswer,
  loadTopicModelsMarkdown,
  loadTopicOverlay,
  loadTopicSectionMarkdown,
  loadTransferPractice,
} from '../data/curriculumLoader';
import { MASTERY_LABELS, type MasteryStage, type UnitStepId } from '../data/learnerDb';
import { useLearner } from '../context/LearnerContext';
import type { NormalizedTopicOverlay, TopicMeta, TransferPracticeItem } from '../types/curriculum';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { MatchingExercise } from '../components/exercises/MatchingExercise';
import { ShortTextExercise } from '../components/exercises/ShortTextExercise';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { LongTextEditor } from '../components/exercises/LongTextEditor';
import { AudioRecorder } from '../components/exercises/AudioRecorder';
import { ChoiceExercise } from '../components/exercises/ChoiceAndOrdering';
import { formatDuration } from '../components/Sidebar';
import { TopicReadingHub, type ReadingSubTab } from '../components/TopicReadingHub';

type WorkspacePanel =
  | UnitStepId
  | 'reading_guide'
  | 'reading_constructs'
  | 'reading_practice'
  | 'unit_notes'
  | 'saved_items';
type PracticeSubTab = 'matching' | 'recall' | 'precision' | 'rewrites' | 'transfer' | 'meaning';

interface UnitWorkspaceProps {
  topicMeta: TopicMeta;
  initialUnitId?: string;
  initialPanel?: WorkspacePanel;
  onExit: () => void;
}

const CORE_STEPS: Array<{ id: UnitStepId; label: string }> = [
  { id: 'understand', label: 'Understand' },
  { id: 'language', label: 'Language' },
  { id: 'practice', label: 'Practice' },
  { id: 'produce', label: 'Produce' },
  { id: 'summary', label: 'Summary' },
];

export function UnitWorkspace({
  topicMeta,
  initialUnitId,
  initialPanel = 'understand',
  onExit,
}: UnitWorkspaceProps) {
  const {
    snapshot,
    completeUnitStep,
    markMastery,
    toggleSaved,
    isSaved,
    upsertNote,
    updateLastLocation,
    showToast,
    timerRunning,
    todayTotalSeconds,
    toggleTimer,
  } = useLearner();

  const [overlay, setOverlay] = useState<NormalizedTopicOverlay | null>(null);
  const [transferAll, setTransferAll] = useState<TransferPracticeItem[]>([]);
  const [unitIndex, setUnitIndex] = useState(0);
  const [panel, setPanel] = useState<WorkspacePanel>(initialPanel);
  const [practiceTab, setPracticeTab] = useState<PracticeSubTab>('matching');
  const [sectionAMd, setSectionAMd] = useState('');
  const [sectionBMd, setSectionBMd] = useState('');
  const [sectionFMd, setSectionFMd] = useState('');
  const [modelsMd, setModelsMd] = useState('');
  const [summaryUnlocked, setSummaryUnlocked] = useState(false);
  const [showTopicIntro, setShowTopicIntro] = useState(false);
  const [unitNoteText, setUnitNoteText] = useState('');
  const [activeVocabNoteId, setActiveVocabNoteId] = useState<string | null>(null);
  const [vocabNoteDraft, setVocabNoteDraft] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadTopicOverlay(topicMeta),
      loadTransferPractice(),
      loadTopicSectionMarkdown(topicMeta, 'A'),
      loadTopicSectionMarkdown(topicMeta, 'B'),
      loadTopicSectionMarkdown(topicMeta, 'F'),
      loadTopicModelsMarkdown(topicMeta),
    ]).then(([ov, tr, mdA, mdB, mdF, mdM]) => {
      if (cancelled) return;
      setOverlay(ov);
      setTransferAll(tr);
      setSectionAMd(mdA);
      setSectionBMd(mdB);
      setSectionFMd(mdF);
      setModelsMd(mdM);
      if (initialUnitId) {
        const idx = ov.units.findIndex((u) => u.id === initialUnitId);
        if (idx >= 0) setUnitIndex(idx);
      } else {
        setUnitIndex(0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [topicMeta, initialUnitId]);

  const unit = overlay?.units[unitIndex] ?? null;

  useEffect(() => {
    if (!unit) return;
    const isReadingPanel =
      panel === 'reading_guide' || panel === 'reading_constructs' || panel === 'reading_practice';
    const stepForLocation: UnitStepId =
      panel === 'unit_notes' || panel === 'saved_items'
        ? 'understand'
        : isReadingPanel
        ? 'readings'
        : panel;
    updateLastLocation({
      topicId: topicMeta.topic_id,
      unitId: unit.id,
      step: stepForLocation,
      unitTitle: `Unit ${unit.number}: ${unit.title}`,
      topicTitle: topicMeta.title,
      updatedAt: Date.now(),
    });
  }, [unit?.id, panel, topicMeta.topic_id, topicMeta.title]);

  useEffect(() => {
    if (!unit) return;
    const existing = snapshot.notes.find((n) => n.id === `unit:${unit.id}`);
    setUnitNoteText(existing?.content ?? '');
    setSummaryUnlocked(false);
  }, [unit?.id]);

  const unitTransfers = useMemo(
    () => (unit ? transferAll.filter((t) => t.unit_id === unit.id) : []),
    [transferAll, unit]
  );

  const unitNichePrompts = useMemo(
    () =>
      overlay && unit
        ? overlay.nicheQuestionAtlas.filter(
            (q) => q.unit_id === unit.id || (q.unit_ids && q.unit_ids.includes(unit.id))
          )
        : [],
    [overlay, unit]
  );

  const unitBridgeTasks = useMemo(
    () =>
      overlay && unit
        ? overlay.bridgeTasks.filter(
            (bt) => bt.unitIds.length === 0 || bt.unitIds.includes(unit.id)
          )
        : [],
    [overlay, unit]
  );

  const unitSavedItems = useMemo(
    () =>
      unit
        ? Object.values(snapshot.bookmarks).filter(
            (b) => b.unitId === unit.id || b.id === unit.id
          )
        : [],
    [snapshot.bookmarks, unit]
  );

  const unitSectionFSlice = useMemo(() => {
    if (!sectionFMd || !unit) return '';
    const num = unit.number;
    const regex = new RegExp(`(###\\s+Unit\\s+${num}\\b[\\s\\S]*?)(?=\\n###\\s+Unit\\s+|\\n##\\s+|$)`, 'i');
    const match = sectionFMd.match(regex);
    return match ? match[1].trim() : '';
  }, [sectionFMd, unit]);

  const hasUnitAttempt = useMemo(() => {
    if (!unit) return false;
    const attempted = Object.values(snapshot.attempts).some((a) => a.unitId === unit.id);
    const produced = snapshot.portfolio.some((p) => p.unitId === unit.id);
    return attempted || produced;
  }, [snapshot.attempts, snapshot.portfolio, unit]);

  const isStepDone = (step: UnitStepId) =>
    unit ? Boolean(snapshot.unitSteps[`${unit.id}:${step}`]?.completed) : false;

  if (!overlay || !unit) {
    return (
      <div className="unit-shell">
        <div className="unit-topbar">
          <button type="button" onClick={onExit}>
            <ArrowLeft size={15} />
            Topics
          </button>
          <strong>{topicMeta.title}</strong>
          <div />
        </div>
        <div className="unit-main">
          <p className="muted">Loading {topicMeta.title}...</p>
        </div>
      </div>
    );
  }

  const languageById = Object.fromEntries(unit.language.map((l) => [l.id, l]));
  const resolvedRefs =
    unit.referenceIds.length > 0
      ? overlay.factualReferences.filter((r) => r.id && unit.referenceIds.includes(r.id))
      : [];

  const handleUnitChange = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= overlay.units.length) return;
    setUnitIndex(nextIdx);
    setPanel('understand');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveUnitNote = async () => {
    await upsertNote({
      id: `unit:${unit.id}`,
      scope: 'unit',
      refId: unit.id,
      title: `Unit ${unit.number}: ${unit.title}`,
      topicId: topicMeta.topic_id,
      content: unitNoteText,
    });
    showToast('Unit note saved');
  };

  const openVocabNote = (langId: string) => {
    if (activeVocabNoteId === langId) {
      setActiveVocabNoteId(null);
      return;
    }
    const existing = snapshot.notes.find((n) => n.id === `vocab:${langId}`);
    setVocabNoteDraft(existing?.content ?? '');
    setActiveVocabNoteId(langId);
  };

  const saveVocabNote = async (langId: string, target: string) => {
    await upsertNote({
      id: `vocab:${langId}`,
      scope: 'vocabulary',
      refId: langId,
      title: target,
      topicId: topicMeta.topic_id,
      content: vocabNoteDraft,
    });
    showToast('Vocabulary note saved');
    setActiveVocabNoteId(null);
  };

  const unitBookmarked = isSaved('unit', unit.id);

  return (
    <div className="unit-shell">
      {/* Top Topic Bar (no unit dropdown) */}
      <header className="unit-topbar">
        <div className="row">
          <button type="button" onClick={onExit}>
            <ArrowLeft size={15} />
            Topics
          </button>
          <span style={{ opacity: 0.5 }}>/</span>
          <strong style={{ fontSize: 16 }}>
            {String(topicMeta.number).padStart(2, '0')}. {topicMeta.title}
          </strong>
        </div>

        <button type="button" onClick={toggleTimer} title="Toggle study timer">
          {timerRunning ? <Pause size={14} /> : <Play size={14} />}
          {formatDuration(todayTotalSeconds)}
        </button>
      </header>

      <div className="unit-grid">
        {/* Khan-style Left Unit Sidebar */}
        <aside className="unit-sidebar">
          {/* Unit Number Bar with attached Back & Next arrows */}
          <div className="unit-number-bar">
            <button
              type="button"
              onClick={() => handleUnitChange(unitIndex - 1)}
              disabled={unitIndex === 0}
              aria-label="Previous unit"
              title="Previous unit"
            >
              <ChevronLeft size={16} />
            </button>
            <span>
              Unit {unit.number} / {String(overlay.units.length).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => handleUnitChange(unitIndex + 1)}
              disabled={unitIndex === overlay.units.length - 1}
              aria-label="Next unit"
              title="Next unit"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          {/* Separate clean Unit Name box directly below */}
          <div className="unit-name-box">
            <div className="row-between" style={{ alignItems: 'flex-start', gap: 6 }}>
              <div className="unit-title">{unit.title}</div>
              <button
                type="button"
                className="ghost"
                style={{ padding: 4 }}
                onClick={() =>
                  toggleSaved({
                    type: 'unit',
                    id: unit.id,
                    title: `Unit ${unit.number}: ${unit.title}`,
                    subtitle: topicMeta.title,
                    topicId: topicMeta.topic_id,
                    unitId: unit.id,
                  })
                }
                title="Bookmark this unit"
              >
                <Bookmark size={15} fill={unitBookmarked ? 'currentColor' : 'none'} />
              </button>
            </div>
          </div>

          {/* 5 Core Steps */}
          <div className="stack-sm" style={{ gap: 4 }}>
            {CORE_STEPS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`unit-step-btn ${panel === s.id ? 'active' : ''}`}
                onClick={() => setPanel(s.id)}
              >
                <span>{s.label}</span>
                {isStepDone(s.id) && <CheckCircle2 size={15} className="step-check" />}
              </button>
            ))}
          </div>

          {/* TOPIC READINGS (Consistent icons, zero counts) */}
          <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 10, marginTop: 4 }}>
            <div className="eyebrow" style={{ padding: '0 10px 6px' }}>
              Topic Readings
            </div>
            <div className="stack-sm" style={{ gap: 4 }}>
              <button
                type="button"
                className={`unit-step-btn ${panel === 'reading_guide' || panel === 'readings' ? 'active' : ''}`}
                onClick={() => setPanel('reading_guide')}
              >
                <BookOpen size={15} />
                <span>Prose Guide</span>
              </button>
              <button
                type="button"
                className={`unit-step-btn ${panel === 'reading_constructs' ? 'active' : ''}`}
                onClick={() => setPanel('reading_constructs')}
              >
                <Layers size={15} />
                <span>Constructs</span>
              </button>
              <button
                type="button"
                className={`unit-step-btn ${panel === 'reading_practice' ? 'active' : ''}`}
                onClick={() => setPanel('reading_practice')}
              >
                <PenLine size={15} />
                <span>Construct Practice</span>
              </button>
            </div>
          </div>

          {/* UNIT RESOURCES */}
          <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 10, marginTop: 4 }}>
            <div className="eyebrow" style={{ padding: '0 10px 6px' }}>
              Resources
            </div>
            <div className="stack-sm" style={{ gap: 4 }}>
              <button
                type="button"
                className={`unit-step-btn ${panel === 'unit_notes' ? 'active' : ''}`}
                onClick={() => setPanel('unit_notes')}
              >
                <NotebookPen size={15} />
                <span>Unit notes</span>
              </button>
              <button
                type="button"
                className={`unit-step-btn ${panel === 'saved_items' ? 'active' : ''}`}
                onClick={() => setPanel('saved_items')}
              >
                <Bookmark size={15} />
                <span>Saved items</span>
              </button>
            </div>
          </div>
        </aside>

        {/* Main Content Pane */}
        <main className="unit-main">
          {/* STEP 1: UNDERSTAND */}
          {panel === 'understand' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Understand</div>
                <h1 style={{ marginTop: 4 }}>{unit.title}</h1>
              </div>

              {sectionAMd && sectionAMd.length < 3000 && (
                <div className="card-flat stack-sm">
                  <div className="row-between">
                    <span className="eyebrow">Topic Opening Essay</span>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setShowTopicIntro((v) => !v)}
                    >
                      {showTopicIntro ? 'Hide essay' : 'Read opening essay'}
                    </button>
                  </div>
                  {showTopicIntro && <MarkdownRenderer content={sectionAMd} />}
                </div>
              )}

              <section className="card stack-md">
                <div className="eyebrow">Core concepts & distinctions</div>
                <p style={{ fontSize: 16.5, lineHeight: 1.78 }}>{unit.knowledge}</p>
              </section>

              {unit.argumentsText && (
                <section className="card stack-md" style={{ background: 'rgba(247, 243, 236, 0.85)' }}>
                  <div className="eyebrow">Competing arguments & nuanced positions</div>
                  <p style={{ fontSize: 15.5, lineHeight: 1.72 }}>{unit.argumentsText}</p>
                </section>
              )}

              {unit.knowledgeRetrieval.length > 0 && (
                <section className="stack-md">
                  <div className="eyebrow">Knowledge check</div>
                  {unit.knowledgeRetrieval.map((kr, idx) => (
                    <SentenceEditor
                      key={kr.id}
                      itemId={kr.id}
                      kind="transfer"
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      originalPrompt={kr.prompt}
                      modelAnswer={kr.answer}
                    />
                  ))}
                </section>
              )}

              {(unit.referencesText || resolvedRefs.length > 0) && (
                <section className="card-flat stack-sm">
                  <div className="eyebrow">Reference direction</div>
                  {unit.referencesText && (
                    <p className="muted" style={{ fontSize: 13.5 }}>
                      {unit.referencesText}
                    </p>
                  )}
                  {resolvedRefs.length > 0 && (
                    <div className="stack-sm">
                      {resolvedRefs.map((ref, idx) => (
                        <div key={ref.id || idx} style={{ fontSize: 13.5 }}>
                          {ref.url ? (
                            <a href={ref.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                              {ref.title}
                            </a>
                          ) : (
                            <strong>{ref.title}</strong>
                          )}
                          {ref.scope && <span className="muted"> — {ref.scope}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              <div className="row-between">
                <button
                  type="button"
                  onClick={() => completeUnitStep(unit.id, topicMeta.topic_id, 'understand', !isStepDone('understand'))}
                >
                  <CheckCircle2 size={15} />
                  {isStepDone('understand') ? 'Marked understood' : 'Mark Understand complete'}
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    await completeUnitStep(unit.id, topicMeta.topic_id, 'understand', true);
                    setPanel('language');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  Up next: Language
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: LANGUAGE */}
          {panel === 'language' && (
            <div className="stack-lg">
              <div className="row-between">
                <div>
                  <div className="eyebrow">Unit {unit.number}: Language</div>
                  <h1 style={{ marginTop: 4 }}>Target expressions</h1>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    for (const item of unit.language) {
                      await markMastery({
                        contextId: item.id,
                        topicId: topicMeta.topic_id,
                        unitId: unit.id,
                        target: item.target,
                        meaning: item.meaning,
                        minStage: 1,
                      });
                    }
                    await completeUnitStep(unit.id, topicMeta.topic_id, 'language', true);
                    showToast('Marked all expressions as Encountered');
                  }}
                >
                  <CheckCircle2 size={15} />
                  Mark all as Encountered
                </button>
              </div>

              <div className="stack-md">
                {unit.language.map((item, idx) => {
                  const rec = snapshot.mastery[item.id];
                  const stage: MasteryStage | 0 = rec?.stage ?? 0;
                  const saved = isSaved('vocabulary', item.id);
                  const existingNote = snapshot.notes.find((n) => n.id === `vocab:${item.id}`);
                  const noteLines = extractCleanNotes(item.register, item.register_normalized);

                  return (
                    <article key={item.id} className="card stack-sm" style={{ padding: '16px 20px' }}>
                      <div className="row-between">
                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <span className="muted" style={{ fontSize: 12 }}>
                            {idx + 1}
                          </span>
                          <h3 style={{ fontSize: 17 }}>{item.target}</h3>
                          {item.register_normalized && (
                            <span className="pill">{item.register_normalized}</span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          {stage > 0 ? (
                            <span
                              className={`mastery-dot stage-${stage}`}
                              title={`${MASTERY_LABELS[stage].title}: ${MASTERY_LABELS[stage].desc}`}
                            >
                              0{stage}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="ghost"
                              style={{ fontSize: 12, padding: '4px 9px' }}
                              onClick={() =>
                                markMastery({
                                  contextId: item.id,
                                  topicId: topicMeta.topic_id,
                                  unitId: unit.id,
                                  target: item.target,
                                  meaning: item.meaning,
                                  minStage: 1,
                                })
                              }
                            >
                              Mark studied
                            </button>
                          )}
                          <button
                            type="button"
                            className="ghost"
                            style={{ padding: 6 }}
                            onClick={() => openVocabNote(item.id)}
                            title="Add personal note"
                          >
                            <NotebookPen size={15} />
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            style={{ padding: 6 }}
                            onClick={() =>
                              toggleSaved({
                                type: 'vocabulary',
                                id: item.id,
                                title: item.target,
                                subtitle: item.meaning,
                                topicId: topicMeta.topic_id,
                                unitId: unit.id,
                              })
                            }
                            title="Save to My Collection"
                          >
                            <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                      </div>

                      <div style={{ fontSize: 14.5 }}>
                        <strong>Meaning:</strong> {item.meaning}
                      </div>

                      <div
                        className="card-flat"
                        style={{ padding: '9px 13px', background: 'var(--ivory)', fontSize: 14.5 }}
                      >
                        {item.example}
                      </div>

                      {/* Warm pinkish-beige Notes box (without repeating register bubble) */}
                      {noteLines.length > 0 && (
                        <div className="notes-box">
                          <div className="notes-box-title">Notes</div>
                          {noteLines.map((line, i) => (
                            <div key={i} className="notes-box-line">
                              {line}
                            </div>
                          ))}
                        </div>
                      )}

                      {existingNote && activeVocabNoteId !== item.id && (
                        <div className="pill pill-gold" style={{ justifySelf: 'start', fontWeight: 600 }}>
                          My note: {existingNote.content}
                        </div>
                      )}

                      {activeVocabNoteId === item.id && (
                        <div className="row" style={{ marginTop: 4 }}>
                          <input
                            type="text"
                            value={vocabNoteDraft}
                            onChange={(e) => setVocabNoteDraft(e.target.value)}
                            placeholder="Write your own example or reminder..."
                            style={{ flex: 1, fontSize: 13.5 }}
                          />
                          <button
                            type="button"
                            className="primary"
                            onClick={() => saveVocabNote(item.id, item.target)}
                          >
                            Save
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="row-between">
                <button type="button" onClick={() => setPanel('understand')}>
                  <ArrowLeft size={15} />
                  Understand
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    await completeUnitStep(unit.id, topicMeta.topic_id, 'language', true);
                    setPanel('practice');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  Up next: Practice
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: PRACTICE */}
          {panel === 'practice' && (
            <div className="stack-lg">
              <div className="row-between">
                <div>
                  <div className="eyebrow">Unit {unit.number}: Practice</div>
                  <h1 style={{ marginTop: 4 }}>Active drills</h1>
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={practiceTab === 'matching' ? 'active' : ''}
                    onClick={() => setPracticeTab('matching')}
                  >
                    Matching
                  </button>
                  <button
                    type="button"
                    className={practiceTab === 'recall' ? 'active' : ''}
                    onClick={() => setPracticeTab('recall')}
                  >
                    Recall
                  </button>
                  <button
                    type="button"
                    className={practiceTab === 'precision' ? 'active' : ''}
                    onClick={() => setPracticeTab('precision')}
                  >
                    Precision
                  </button>
                  <button
                    type="button"
                    className={practiceTab === 'rewrites' ? 'active' : ''}
                    onClick={() => setPracticeTab('rewrites')}
                  >
                    Rewrites
                  </button>
                  {unitTransfers.length > 0 && (
                    <button
                      type="button"
                      className={practiceTab === 'transfer' ? 'active' : ''}
                      onClick={() => setPracticeTab('transfer')}
                    >
                      Transfer
                    </button>
                  )}
                  {overlay.meaningDiscrimination.length > 0 && (
                    <button
                      type="button"
                      className={practiceTab === 'meaning' ? 'active' : ''}
                      onClick={() => setPracticeTab('meaning')}
                    >
                      Meaning
                    </button>
                  )}
                </div>
              </div>

              {practiceTab === 'matching' && (
                <MatchingExercise
                  key={unit.id}
                  topicId={topicMeta.topic_id}
                  unitId={unit.id}
                  language={unit.language}
                  options={unit.matchingOptions}
                  matchingKey={unit.matchingKey}
                />
              )}

              {practiceTab === 'recall' && (
                <div className="stack-md">
                  {unit.language.map((item, idx) => {
                    const expected = extractExpectedRecallAnswer(
                      item.example,
                      item.recall_prompt,
                      item.surface_answer,
                      item.target
                    );
                    return (
                      <ShortTextExercise
                        key={item.id}
                        itemId={item.recall_id || `${item.id}-RECALL`}
                        kind="recall"
                        topicId={topicMeta.topic_id}
                        unitId={unit.id}
                        contextId={item.id}
                        eyebrow={String(idx + 1)}
                        meaning={item.meaning}
                        contextPrompt={item.recall_prompt}
                        canonicalAnswer={expected.canonical}
                        acceptedAnswers={expected.accepted}
                        explanation={item.register}
                        bookmarkType="vocabulary"
                        bookmarkTitle={item.target}
                      />
                    );
                  })}
                </div>
              )}

              {practiceTab === 'precision' && (
                <div className="stack-md">
                  {unit.precision.map((p, idx) => (
                    <ShortTextExercise
                      key={p.id}
                      itemId={p.id}
                      kind="precision"
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      contextPrompt={p.prompt}
                      canonicalAnswer={p.answer}
                      acceptedAnswers={p.accepted_answers}
                      explanation={p.note}
                    />
                  ))}
                </div>
              )}

              {practiceTab === 'rewrites' && (
                <div className="stack-md">
                  {unit.rewrites.map((rw, idx) => {
                    const linkedLang = rw.language_id ? languageById[rw.language_id] : undefined;
                    const stageStr = rw.practice_stage || rw.practiceStage || '';
                    const stageBadge = stageStr.toLowerCase().includes('new-context')
                      ? 'New context'
                      : undefined;
                    return (
                      <SentenceEditor
                        key={rw.id}
                        itemId={rw.id}
                        kind="rewrite"
                        topicId={topicMeta.topic_id}
                        unitId={unit.id}
                        contextId={rw.language_id}
                        targetLabel={linkedLang?.target}
                        eyebrow={String(idx + 1)}
                        badgeText={stageBadge}
                        originalPrompt={rw.prompt}
                        cue={rw.cue}
                        modelAnswer={rw.answer}
                        guidance={rw.note}
                      />
                    );
                  })}
                </div>
              )}

              {practiceTab === 'transfer' && (
                <div className="stack-md">
                  {unitTransfers.map((tr, idx) => {
                    const targetItem = languageById[tr.target_context_id];
                    const isUncued = tr.cue_mode === 'uncued';
                    return (
                      <SentenceEditor
                        key={tr.id}
                        itemId={tr.id}
                        kind="transfer"
                        topicId={topicMeta.topic_id}
                        unitId={unit.id}
                        contextId={tr.target_context_id}
                        targetLabel={targetItem?.target}
                        eyebrow={String(idx + 1)}
                        badgeText={`New context: ${tr.new_context}`}
                        originalPrompt={tr.prompt}
                        cue={tr.optional_cue || targetItem?.target}
                        hideCueByDefault={isUncued}
                        modelAnswer={tr.example_answer}
                        guidance={tr.assessment_guidance}
                      />
                    );
                  })}
                </div>
              )}

              {practiceTab === 'meaning' && (
                <div className="stack-md">
                  {overlay.meaningDiscrimination.map((md, idx) => (
                    <ChoiceExercise
                      key={md.id}
                      itemId={md.id}
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      prompt={md.prompt}
                      options={md.options.map((opt) => ({ value: opt, label: opt }))}
                      correctValue={md.answer}
                      note={md.note}
                    />
                  ))}
                </div>
              )}

              <div className="row-between">
                <button type="button" onClick={() => setPanel('language')}>
                  <ArrowLeft size={15} />
                  Language
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    await completeUnitStep(unit.id, topicMeta.topic_id, 'practice', true);
                    setPanel('produce');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  Up next: Produce
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: PRODUCE */}
          {panel === 'produce' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Produce</div>
                <h1 style={{ marginTop: 4 }}>Independent writing & speaking</h1>
              </div>

              {unit.bridge && (
                <section className="card-flat" style={{ background: 'var(--ivory)' }}>
                  <div className="eyebrow">Bridge sentence</div>
                  <p style={{ marginTop: 6, fontStyle: 'italic', fontSize: 15.5 }}>{unit.bridge}</p>
                </section>
              )}

              {unit.craft && (
                <section className="stack-sm">
                  <LongTextEditor
                    key={unit.craft.id}
                    promptId={unit.craft.id}
                    topicId={topicMeta.topic_id}
                    unitId={unit.id}
                    eyebrow="Craft"
                    operation={unit.craft.operation}
                    prompt={unit.craft.prompt}
                    extraGuidance={unit.craft.guidance}
                    suggestedLanguage={unit.language.slice(0, 6)}
                  />
                </section>
              )}

              <section className="stack-md">
                <h2>Writing</h2>
                {unit.writing.map((w, idx) => {
                  const suggested = (w.optional_language_ids || [])
                    .map((id) => languageById[id])
                    .filter(Boolean);
                  return (
                    <LongTextEditor
                      key={w.id}
                      promptId={w.id}
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      operation={w.operation}
                      prompt={w.prompt}
                      suggestedLanguage={suggested}
                    />
                  );
                })}
              </section>

              {unitNichePrompts.length > 0 && (
                <section className="stack-md">
                  <h2>Extended prompts</h2>
                  {unitNichePrompts.map((nq, idx) => {
                    const suggested = (nq.optional_language_ids || [])
                      .map((id) => languageById[id])
                      .filter(Boolean);
                    return (
                      <LongTextEditor
                        key={nq.id}
                        promptId={nq.id}
                        topicId={topicMeta.topic_id}
                        unitId={unit.id}
                        eyebrow={String(idx + 1)}
                        operation={nq.theme}
                        prompt={nq.prompt}
                        extraGuidance={nq.argument_distinction}
                        suggestedLanguage={suggested}
                      />
                    );
                  })}
                </section>
              )}

              {unitBridgeTasks.length > 0 && (
                <section className="stack-md">
                  <h2>Bridge & synthesis</h2>
                  {unitBridgeTasks.map((bt, idx) => (
                    <SentenceEditor
                      key={bt.id}
                      itemId={bt.id}
                      kind="transfer"
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      badgeText={bt.label}
                      originalPrompt={bt.prompt}
                      modelAnswer={bt.answer}
                    />
                  ))}
                </section>
              )}

              <section className="stack-md">
                <h2>Speaking</h2>
                {unit.speaking.map((s, idx) => (
                  <AudioRecorder
                    key={s.id}
                    promptId={s.id}
                    topicId={topicMeta.topic_id}
                    unitId={unit.id}
                    eyebrow={String(idx + 1)}
                    prompt={s.prompt}
                  />
                ))}
              </section>

              <div className="row-between">
                <button type="button" onClick={() => setPanel('practice')}>
                  <ArrowLeft size={15} />
                  Practice
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    await completeUnitStep(unit.id, topicMeta.topic_id, 'produce', true);
                    setPanel('summary');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  Up next: Summary
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 5: SUMMARY */}
          {panel === 'summary' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Summary</div>
                <h1 style={{ marginTop: 4 }}>Answers & model writing</h1>
              </div>

              {!summaryUnlocked && !hasUnitAttempt ? (
                <div className="card stack-md" style={{ background: 'rgba(255, 245, 194, 0.45)' }}>
                  <div className="row">
                    <Lock size={18} />
                    <h3>Try practicing or writing first</h3>
                  </div>
                  <p className="muted" style={{ fontSize: 14.5 }}>
                    Attempt at least one exercise or writing task before checking Section F models.
                  </p>
                  <div className="row">
                    <button type="button" className="primary" onClick={() => setPanel('practice')}>
                      Go to Practice
                    </button>
                    <button type="button" onClick={() => setSummaryUnlocked(true)}>
                      <Eye size={14} />
                      Reveal answers anyway
                    </button>
                  </div>
                </div>
              ) : (
                <div className="stack-lg">
                  {unitSectionFSlice ? (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Unit {unit.number} Answer Key
                      </div>
                      <MarkdownRenderer content={unitSectionFSlice} />
                    </section>
                  ) : (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Section F Answer Key
                      </div>
                      <MarkdownRenderer content={sectionFMd} />
                    </section>
                  )}

                  {modelsMd && (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Topic Anchor Models
                      </div>
                      <MarkdownRenderer content={modelsMd} />
                    </section>
                  )}

                  {overlay.spokenModelsMarkdown && (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Spoken Models
                      </div>
                      <MarkdownRenderer content={overlay.spokenModelsMarkdown} />
                    </section>
                  )}
                </div>
              )}

              <div className="row-between">
                <button
                  type="button"
                  onClick={() => completeUnitStep(unit.id, topicMeta.topic_id, 'summary', !isStepDone('summary'))}
                >
                  <CheckCircle2 size={15} />
                  {isStepDone('summary') ? 'Unit completed' : 'Mark Unit Summary complete'}
                </button>
                {unitIndex < overlay.units.length - 1 && (
                  <button
                    type="button"
                    className="primary"
                    onClick={async () => {
                      await completeUnitStep(unit.id, topicMeta.topic_id, 'summary', true);
                      handleUnitChange(unitIndex + 1);
                    }}
                  >
                    Next unit: Unit {overlay.units[unitIndex + 1].number}
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TOPIC READINGS AREA (Shows only the chosen tab; sidebar handles switching) */}
          {(panel === 'readings' ||
            panel === 'reading_guide' ||
            panel === 'reading_constructs' ||
            panel === 'reading_practice') && (
            <TopicReadingHub
              overlay={overlay}
              sectionBMd={sectionBMd}
              showTabSwitcher={false}
              initialSubTab={
                panel === 'reading_constructs'
                  ? 'constructs'
                  : panel === 'reading_practice'
                  ? 'practice'
                  : 'guide'
              }
              onSubTabChange={(next: ReadingSubTab) => {
                setPanel(
                  next === 'constructs'
                    ? 'reading_constructs'
                    : next === 'practice'
                    ? 'reading_practice'
                    : 'reading_guide'
                );
              }}
            />
          )}

          {/* RESOURCE: UNIT NOTES */}
          {panel === 'unit_notes' && (
            <div className="stack-md">
              <div>
                <div className="eyebrow">Unit {unit.number}: Notes</div>
                <h1 style={{ marginTop: 4 }}>Unit notes</h1>
              </div>
              <div className="card stack-md">
                <textarea
                  rows={12}
                  value={unitNoteText}
                  onChange={(e) => setUnitNoteText(e.target.value)}
                  placeholder="Write summaries, personal examples, or reflections for this unit..."
                  style={{ width: '100%', resize: 'vertical', lineHeight: 1.65 }}
                />
                <div className="row-between">
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Synced with your Notebook.
                  </span>
                  <button type="button" className="primary" onClick={handleSaveUnitNote}>
                    <Save size={14} />
                    Save unit note
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* RESOURCE: SAVED ITEMS */}
          {panel === 'saved_items' && (
            <div className="stack-md">
              <div>
                <div className="eyebrow">Unit {unit.number}: Saved</div>
                <h1 style={{ marginTop: 4 }}>Saved items</h1>
              </div>
              {unitSavedItems.length === 0 ? (
                <div className="card">
                  <p className="muted">
                    Bookmark expressions, rewrites, or the unit itself to keep quick references here.
                  </p>
                </div>
              ) : (
                <div className="stack-sm">
                  {unitSavedItems.map((b) => (
                    <div key={b.key} className="card-flat row-between">
                      <div>
                        <span className="eyebrow">{b.type}</span>
                        <div style={{ fontWeight: 700 }}>{b.title}</div>
                        {b.subtitle && (
                          <div className="muted" style={{ fontSize: 13.5 }}>
                            {b.subtitle}
                          </div>
                        )}
                      </div>
                      <button type="button" className="ghost" onClick={() => toggleSaved(b)}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
