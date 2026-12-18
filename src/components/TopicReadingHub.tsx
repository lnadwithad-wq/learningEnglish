/**
 * TopicReadingHub.tsx
 *
 * Unified, dedicated Topic Readings area shared by:
 *  - UnitWorkspace -> Topic Readings sidebar (showTabSwitcher = false, since the sidebar switches tabs)
 *  - Main Reading tab (showTabSwitcher = true)
 *
 * Clean, calm presentation:
 *  - Prose Guide: clean essay commentary (raw tables stripped) + Reading notes
 *  - Constructs: shared topic language cards (mark studied, note, bookmark, pinkish-beige Notes box, Practice link)
 *  - Construct Practice: all topic construct rewrites with clean numbering (1, 2, 3), essay filter, and pagination
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  NotebookPen,
  Search,
  X,
} from 'lucide-react';
import { extractCleanNotes } from '../data/curriculumLoader';
import { MASTERY_LABELS, type MasteryStage } from '../data/learnerDb';
import { useLearner } from '../context/LearnerContext';
import type { NormalizedTopicOverlay, RewriteItem, SourceMiningItem } from '../types/curriculum';
import { ProseGuideView } from './ProseGuideView';
import { SentenceEditor } from './exercises/SentenceEditor';
import { CleanSelect } from './CleanSelect';
import { SpeakButton } from './SpeakButton';
import { NoteEditor } from './NoteEditor';

export type ReadingSubTab = 'guide' | 'constructs' | 'practice';

interface TopicReadingHubProps {
  overlay: NormalizedTopicOverlay;
  sectionBMd: string;
  initialSubTab?: ReadingSubTab;
  showTabSwitcher?: boolean;
  onSubTabChange?: (tab: ReadingSubTab) => void;
}

const PAGE_SIZE = 15;

const TAB_TITLES: Record<ReadingSubTab, string> = {
  guide: 'Prose Guide',
  constructs: 'Constructs',
  practice: 'Construct Practice',
};

function shortAuthor(label: string): string {
  return label
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .split(/[:—–,]/)[0]
    .trim();
}

export function TopicReadingHub({
  overlay,
  sectionBMd,
  initialSubTab = 'guide',
  showTabSwitcher = true,
  onSubTabChange,
}: TopicReadingHubProps) {
  const { snapshot, markMastery, toggleSaved, isSaved, upsertNote, showToast } = useLearner();
  const topicMeta = overlay.meta;

  const [subTab, setSubTab] = useState<ReadingSubTab>(initialSubTab);
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState<'all' | 'model' | 'contextual' | 'reconstruction'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [practiceStatusFilter, setPracticeStatusFilter] = useState<
    'all' | 'unattempted' | 'completed' | 'review'
  >('all');
  const [focusedConstructId, setFocusedConstructId] = useState<string | null>(null);
  const [practicePage, setPracticePage] = useState(0);

  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    setSourceFilter('ALL');
    setModeFilter('all');
    setFocusedConstructId(null);
    setPracticePage(0);
    setSearchQuery('');
  }, [topicMeta.topic_id]);

  const switchSubTab = (next: ReadingSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  const miningById = useMemo(
    () => new Map<string, SourceMiningItem>(overlay.sourceMining.map((m) => [m.id, m])),
    [overlay.sourceMining]
  );

  const essaySources = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of overlay.sourceMining) {
      if (!seen.has(m.source)) seen.set(m.source, m.sourceLabel);
    }
    return Array.from(seen.entries()).map(([code, label]) => ({ code, label }));
  }, [overlay.sourceMining]);

  const filteredConstructs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return overlay.sourceMining.filter((m) => {
      if (sourceFilter !== 'ALL' && m.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        m.pattern.toLowerCase().includes(q) ||
        m.functionText.toLowerCase().includes(q) ||
        m.originalExample.toLowerCase().includes(q) ||
        m.register.toLowerCase().includes(q)
      );
    });
  }, [overlay.sourceMining, sourceFilter, searchQuery]);

  const getLinkedConstructs = (rw: RewriteItem): SourceMiningItem[] => {
    const ids = rw.linkedMiningIds ?? (rw.mining_id ? [rw.mining_id] : []);
    return ids.map((id) => miningById.get(id)).filter((m): m is SourceMiningItem => Boolean(m));
  };

  const hasBatchModes = useMemo(
    () =>
      overlay.sourceRewrites.some(
        (rw) =>
          rw.taskKind === 'contextual_reformulation' ||
          rw.taskKind === 'source_model_reconstruction'
      ),
    [overlay.sourceRewrites]
  );

  const filteredPractice = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return overlay.sourceRewrites.filter((rw) => {
      const linked = getLinkedConstructs(rw);
      if (focusedConstructId) {
        const matchesConstruct =
          (rw.linkedMiningIds?.includes(focusedConstructId) ?? false) ||
          rw.mining_id === focusedConstructId ||
          (miningById.get(focusedConstructId)?.directPracticeIds.includes(rw.id) ?? false);
        if (!matchesConstruct) return false;
      } else if (sourceFilter !== 'ALL') {
        if (!linked.some((m) => m.source === sourceFilter)) return false;
      }

      if (modeFilter === 'contextual' && rw.taskKind !== 'contextual_reformulation') return false;
      if (modeFilter === 'reconstruction' && rw.taskKind !== 'source_model_reconstruction') return false;
      if (
        modeFilter === 'model' &&
        (rw.taskKind === 'contextual_reformulation' ||
          rw.taskKind === 'source_model_reconstruction')
      ) {
        return false;
      }

      const attempt = snapshot.attempts[rw.id];
      if (practiceStatusFilter === 'unattempted' && attempt) return false;
      if (practiceStatusFilter === 'completed' && (!attempt || !attempt.correct)) return false;
      if (practiceStatusFilter === 'review' && (!attempt || attempt.correct)) return false;

      if (!q) return true;
      return (
        rw.prompt.toLowerCase().includes(q) ||
        rw.cue.toLowerCase().includes(q) ||
        linked.some((m) => m.pattern.toLowerCase().includes(q))
      );
    });
  }, [
    overlay.sourceRewrites,
    focusedConstructId,
    sourceFilter,
    modeFilter,
    practiceStatusFilter,
    searchQuery,
    snapshot.attempts,
    miningById,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredPractice.length / PAGE_SIZE));
  const safePage = Math.min(practicePage, totalPages - 1);
  const pagedPractice = filteredPractice.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const focusedConstruct = focusedConstructId ? miningById.get(focusedConstructId) ?? null : null;

  const openConstructNote = (constructId: string) => {
    if (activeNoteId === constructId) {
      setActiveNoteId(null);
      return;
    }
    const existing = snapshot.notes.find((n) => n.id === `construct:${constructId}`);
    setNoteDraft(existing?.content ?? '');
    setActiveNoteId(constructId);
  };

  const saveConstructNote = async (m: SourceMiningItem) => {
    if (!noteDraft.trim()) return;
    await upsertNote({
      id: `construct:${m.id}`,
      scope: 'construct',
      refId: m.id,
      title: m.pattern,
      topicId: topicMeta.topic_id,
      content: noteDraft.trim(),
    });
    showToast('Note saved');
    setActiveNoteId(null);
  };

  const jumpToPracticeForConstruct = (constructId: string) => {
    setFocusedConstructId(constructId);
    setPracticeStatusFilter('all');
    setPracticePage(0);
    setSearchQuery('');
    switchSubTab('practice');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="stack-lg">
      {/* Header showing ONLY the active tab cleanly */}
      <div className="row-between">
        <div>
          <div className="eyebrow">Topic Readings</div>
          <h1 style={{ marginTop: 4 }}>{TAB_TITLES[subTab]}</h1>
        </div>
        {showTabSwitcher && (
          <div className="segmented">
            <button
              type="button"
              className={subTab === 'guide' ? 'active' : ''}
              onClick={() => switchSubTab('guide')}
            >
              Prose Guide
            </button>
            <button
              type="button"
              className={subTab === 'constructs' ? 'active' : ''}
              onClick={() => switchSubTab('constructs')}
            >
              Constructs
            </button>
            <button
              type="button"
              className={subTab === 'practice' ? 'active' : ''}
              onClick={() => switchSubTab('practice')}
            >
              Construct Practice
            </button>
          </div>
        )}
      </div>

      {/* SUB-TAB 1: EDITORIAL PROSE GUIDE + OPTIONAL READING QUESTIONS (Topics 13-23) */}
      {subTab === 'guide' && (
        <div className="stack-lg">
          <ProseGuideView
            topicId={topicMeta.topic_id}
            topicTitle={topicMeta.title}
            sectionBMd={sectionBMd}
            onJumpToConstructs={() => switchSubTab('constructs')}
          />

          {overlay.readingQuestions.length > 0 && (
            <section className="stack-md">
              <div>
                <div className="eyebrow">Reading comprehension</div>
                <h2 style={{ marginTop: 3 }}>Reading questions</h2>
              </div>
              {overlay.readingQuestions.map((rq, idx) => (
                <SentenceEditor
                  key={rq.id}
                  itemId={rq.id}
                  kind="source_rewrite"
                  topicId={topicMeta.topic_id}
                  unitId={`${topicMeta.topic_id}-READING`}
                  eyebrow={String(idx + 1)}
                  badgeText={shortAuthor(rq.sourceLabel)}
                  originalPrompt={rq.prompt}
                  modelAnswer={rq.answer}
                />
              ))}
            </section>
          )}
        </div>
      )}

      {/* SUB-TAB 2: CONSTRUCTS */}
      {subTab === 'constructs' && (
        <div className="stack-md">
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 13,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  opacity: 0.55,
                }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search constructs, functions, or examples..."
                style={{ width: '100%', paddingLeft: 38 }}
              />
            </div>
            <CleanSelect
              ariaLabel="Filter by essay"
              value={sourceFilter}
              onChange={setSourceFilter}
              minWidth={210}
              options={[
                { value: 'ALL', label: 'All essays' },
                ...essaySources.map((es) => ({ value: es.code, label: es.label })),
              ]}
            />
            <button
              type="button"
              onClick={async () => {
                for (const m of filteredConstructs) {
                  await markMastery({
                    contextId: m.id,
                    topicId: topicMeta.topic_id,
                    unitId: `${topicMeta.topic_id}-READING`,
                    target: m.pattern,
                    meaning: m.functionText,
                    minStage: 1,
                  });
                }
                showToast('Marked visible constructs as Encountered');
              }}
            >
              <CheckCircle2 size={15} />
              Mark all studied
            </button>
          </div>

          <div className="stack-md">
            {filteredConstructs.map((m, idx) => {
              const rec = snapshot.mastery[m.id];
              const stage: MasteryStage | 0 = rec?.stage ?? 0;
              const saved = isSaved('reading', m.id);
              const existingNote = snapshot.notes.find((n) => n.id === `construct:${m.id}`);
              const hasPractice = m.directPracticeIds.length > 0;
              const noteLines = extractCleanNotes(m.register);

              return (
                <article key={m.id} className="card stack-sm" style={{ padding: '16px 20px' }}>
                  <div className="row-between">
                    <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {idx + 1}
                      </span>
                      <h3 style={{ fontSize: 17 }}>{m.pattern}</h3>
                      <span className="pill">{shortAuthor(m.sourceLabel)}</span>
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
                              contextId: m.id,
                              topicId: topicMeta.topic_id,
                              unitId: `${topicMeta.topic_id}-READING`,
                              target: m.pattern,
                              meaning: m.functionText,
                              minStage: 1,
                            })
                          }
                        >
                          Mark studied
                        </button>
                      )}

                      <SpeakButton text={m.pattern} title="Listen to construct" />

                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: 6 }}
                        onClick={() => openConstructNote(m.id)}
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
                            type: 'reading',
                            id: m.id,
                            title: m.pattern,
                            subtitle: m.functionText,
                            topicId: topicMeta.topic_id,
                          })
                        }
                        title="Save construct"
                      >
                        <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </div>

                  <div style={{ fontSize: 14.5 }}>
                    <strong>Function:</strong> {m.functionText}
                  </div>

                  <div
                    className="card-flat row-between"
                    style={{ padding: '9px 13px', background: 'var(--ivory)', fontSize: 14.5, gap: 10 }}
                  >
                    <span>{m.originalExample}</span>
                    <SpeakButton text={m.originalExample} title="Listen to example" />
                  </div>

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

                  {hasPractice && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                      <button
                        type="button"
                        style={{ padding: '5px 12px', fontSize: 12.5 }}
                        onClick={() => jumpToPracticeForConstruct(m.id)}
                      >
                        Practice
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  )}

                  {existingNote && activeNoteId !== m.id && (
                    <div className="pill pill-gold" style={{ justifySelf: 'start', fontWeight: 600 }}>
                      Note: {existingNote.content}
                    </div>
                  )}

                  {activeNoteId === m.id && (
                    <div className="stack-xs" style={{ marginTop: 4 }}>
                      <NoteEditor
                        rows={2}
                        value={noteDraft}
                        onChange={setNoteDraft}
                        placeholder="Write your own example, pronunciation cue, or reminder..."
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="primary"
                          disabled={!noteDraft.trim()}
                          onClick={() => saveConstructNote(m)}
                        >
                          Save note
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: CONSTRUCT PRACTICE */}
      {subTab === 'practice' && (
        <div className="stack-md">
          <div className="row-between">
            <div className="segmented">
              {(
                [
                  ['all', 'All'],
                  ['unattempted', 'Unattempted'],
                  ['completed', 'Completed'],
                  ['review', 'Needs review'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={practiceStatusFilter === id ? 'active' : ''}
                  onClick={() => {
                    setPracticeStatusFilter(id);
                    setPracticePage(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="row" style={{ flexWrap: 'wrap' }}>
              {hasBatchModes && (
                <CleanSelect
                  ariaLabel="Filter exercise mode"
                  value={modeFilter}
                  onChange={(v) => {
                    setModeFilter(v as typeof modeFilter);
                    setPracticePage(0);
                  }}
                  minWidth={190}
                  options={[
                    { value: 'all', label: 'All modes' },
                    { value: 'model', label: 'Model rewrites' },
                    { value: 'contextual', label: 'Contextual reformulation' },
                    { value: 'reconstruction', label: 'Reconstruction' },
                  ]}
                />
              )}

              {!focusedConstruct && (
                <CleanSelect
                  ariaLabel="Filter by essay"
                  value={sourceFilter}
                  onChange={(v) => {
                    setSourceFilter(v);
                    setPracticePage(0);
                  }}
                  minWidth={210}
                  options={[
                    { value: 'ALL', label: 'All essays' },
                    ...essaySources.map((es) => ({ value: es.code, label: es.label })),
                  ]}
                />
              )}
            </div>
          </div>

          {focusedConstruct && (
            <div
              className="card-flat row-between"
              style={{ background: 'var(--ivory)', borderColor: 'var(--espresso)' }}
            >
              <div>
                <div className="eyebrow">Practicing construct</div>
                <strong>{focusedConstruct.pattern}</strong>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFocusedConstructId(null);
                  setPracticePage(0);
                }}
              >
                <X size={14} />
                Show all
              </button>
            </div>
          )}

          {!focusedConstruct && (
            <div style={{ position: 'relative' }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 13,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  opacity: 0.55,
                }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPracticePage(0);
                }}
                placeholder="Search prompts, key words, or constructs..."
                style={{ width: '100%', paddingLeft: 38 }}
              />
            </div>
          )}

          {pagedPractice.length === 0 ? (
            <div className="card">
              <p className="muted">No exercises match this filter.</p>
            </div>
          ) : (
            <div className="stack-md">
              {pagedPractice.map((rw, idx) => {
                const absoluteIdx = safePage * PAGE_SIZE + idx + 1;
                const linked = getLinkedConstructs(rw);
                const primaryConstruct = linked[0];
                const guidanceLines = [
                  rw.note,
                  primaryConstruct
                    ? `Construct: "${primaryConstruct.pattern}" — ${primaryConstruct.functionText}`
                    : '',
                ].filter(Boolean);

                return (
                  <SentenceEditor
                    key={rw.id}
                    itemId={rw.id}
                    kind="source_rewrite"
                    topicId={topicMeta.topic_id}
                    unitId={`${topicMeta.topic_id}-READING`}
                    contextId={primaryConstruct?.id}
                    targetLabel={primaryConstruct?.pattern}
                    eyebrow={String(absoluteIdx)}
                    badgeText={primaryConstruct ? shortAuthor(primaryConstruct.sourceLabel) : undefined}
                    originalPrompt={rw.prompt}
                    cue={rw.cue}
                    hideCueByDefault={rw.hideCueByDefault}
                    modelAnswer={rw.answer}
                    guidance={guidanceLines.join('\n') || undefined}
                    answerKind={rw.answerKind}
                    criteria={rw.assessmentCriteria}
                    referenceIllustration={rw.referenceFormIllustration}
                  />
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="row-between" style={{ paddingTop: 8 }}>
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => {
                  setPracticePage((p) => Math.max(0, p - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <ChevronLeft size={15} />
                Previous
              </button>
              <span className="muted" style={{ fontSize: 13.5 }}>
                Page {safePage + 1} of {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => {
                  setPracticePage((p) => Math.min(totalPages - 1, p + 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                Next
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
