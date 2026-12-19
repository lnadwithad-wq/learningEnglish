/**
 * ReviewPage.tsx
 *
 * Unified Daily Review hub pooling BOTH Writing & Speaking:
 *  - Every Writing exercise card starts completely BLANK & unrevealed (`freshReviewMode`)
 *    with only a quiet "Last time: Close / Revisit" hint so Mandy tests herself fresh!
 *  - Every Speaking AI review card shows ONLY the question + cue points + target phrases
 *    on the front (NO old transcript, NO feedback yet); clicking "Check yourself" flips to
 *    saved feedback from last time + collapsible model answer, with "Got it" or "Re-grade with AI".
 *  - Every Note card is ultra-minimalist (no tacky +0/+1/+3... pills), gently tinted
 *    sheer blush-beige for Speaking notes and sheer sage-beige for Writing notes.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  extractExpectedRecallAnswer,
  loadCompleteContextIndex,
  loadTopicOverlay,
  loadTransferPractice,
} from '../data/curriculumLoader';
import { useLearner } from '../context/LearnerContext';
import { getDailyReviewSummary, getLocalDateKey, type AttemptRecord } from '../data/learnerDb';
import type {
  ContextOccurrence,
  NormalizedTopicOverlay,
  TopicMeta,
  TransferPracticeItem,
} from '../types/curriculum';
import { ShortTextExercise } from '../components/exercises/ShortTextExercise';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { SpeakingReviewCard } from '../components/SpeakingFeedbackBox';
import { SpacedRepetitionPanel, SpacedReviewCard } from './SpacedRepetitionPage';

function lastHintForAttempt(att: AttemptRecord): string | undefined {
  if (att.rating === 'close') return 'Last time: Close';
  if (att.rating === 'revisit' || !att.correct) return 'Last time: Revisit';
  return undefined;
}

export function ReviewPage({ topics }: { topics: TopicMeta[] }) {
  const {
    snapshot,
    reviewSpacedItem,
    snoozeSpacedItem,
    removeSpacedItem,
    reviewNote,
    snoozeNote,
    removeNote,
    removeSpeakingReview,
    pushSpeakingReview,
    saveSpeakingFeedbackBatch,
  } = useLearner();

  const [mode, setMode] = useState<'due' | 'exercises' | 'notes'>('due');
  const [contextMap, setContextMap] = useState<Record<string, ContextOccurrence>>({});
  const [transfers, setTransfers] = useState<TransferPracticeItem[]>([]);
  const [overlaysByTopic, setOverlaysByTopic] = useState<Record<string, NormalizedTopicOverlay>>({});
  const [shuffleSeed, setShuffleSeed] = useState(0);

  const todayKey = getLocalDateKey();
  const summary = useMemo(() => getDailyReviewSummary(snapshot), [snapshot]);

  useEffect(() => {
    Promise.all([loadCompleteContextIndex(), loadTransferPractice()]).then(([groups, tr]) => {
      const map: Record<string, ContextOccurrence> = {};
      for (const g of groups) {
        for (const c of g.contexts) map[c.id] = c;
      }
      setContextMap(map);
      setTransfers(tr);
    });
  }, []);

  useEffect(() => {
    const neededTopicIds = new Set<string>();
    for (const att of summary.dueExercises) {
      if (att.topicId && !overlaysByTopic[att.topicId]) {
        neededTopicIds.add(att.topicId);
      }
    }
    if (neededTopicIds.size === 0) return;

    let cancelled = false;
    const metas = topics.filter((t) => neededTopicIds.has(t.topic_id));
    Promise.all(metas.map((m) => loadTopicOverlay(m).then((ov) => [m.topic_id, ov] as const))).then(
      (entries) => {
        if (cancelled) return;
        setOverlaysByTopic((prev) => {
          const next = { ...prev };
          for (const [tid, ov] of entries) next[tid] = ov;
          return next;
        });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [summary.dueExercises, topics, overlaysByTopic]);

  const topicIdByName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of topics) map[t.key.toLowerCase()] = t.topic_id;
    return map;
  }, [topics]);

  const transferById = useMemo(
    () => new Map(transfers.map((t) => [t.id, t])),
    [transfers]
  );

  // Resolve any due Writing exercise attempt into a FRESH (blank, unrevealed) interactive card
  const renderDueAttemptCard = (att: AttemptRecord, idx: number): React.ReactNode => {
    const hint = lastHintForAttempt(att);

    if (att.kind === 'transfer') {
      const tr = transferById.get(att.itemId);
      if (tr) {
        const occ = contextMap[tr.target_context_id];
        return (
          <div key={`due-${att.itemId}-${shuffleSeed}`} className="surface-writing" style={{ borderRadius: 16 }}>
            <SentenceEditor
              itemId={tr.id}
              kind="transfer"
              topicId={att.topicId}
              unitId={tr.unit_id}
              contextId={tr.target_context_id}
              targetLabel={occ?.target}
              eyebrow={`Transfer ${idx + 1}`}
              badgeText={`New context: ${tr.new_context}`}
              lastStatusHint={hint}
              freshReviewMode
              originalPrompt={tr.prompt}
              cue={tr.optional_cue || occ?.target}
              hideCueByDefault={tr.cue_mode === 'uncued'}
              modelAnswer={tr.example_answer}
              guidance={tr.assessment_guidance}
            />
          </div>
        );
      }
    }

    const ov = overlaysByTopic[att.topicId];
    if (ov) {
      const sr = ov.sourceRewrites.find((r) => r.id === att.itemId);
      if (sr) {
        return (
          <div key={`due-${att.itemId}-${shuffleSeed}`} className="surface-writing" style={{ borderRadius: 16 }}>
            <SentenceEditor
              itemId={sr.id}
              kind="source_rewrite"
              topicId={att.topicId}
              eyebrow={`Construct ${idx + 1}`}
              lastStatusHint={hint}
              freshReviewMode
              originalPrompt={sr.prompt}
              cue={sr.cue}
              hideCueByDefault={sr.hideCueByDefault}
              modelAnswer={sr.answer}
              guidance={sr.note}
              answerKind={sr.answerKind}
              criteria={sr.assessmentCriteria}
              referenceIllustration={sr.referenceFormIllustration}
            />
          </div>
        );
      }

      for (const u of ov.units) {
        const lang = u.language.find(
          (l) => (l.recall_id || `${l.id}-RECALL`) === att.itemId || `${l.id}-REV` === att.itemId
        );
        if (lang) {
          const expected = extractExpectedRecallAnswer(
            lang.example,
            lang.recall_prompt,
            lang.surface_answer,
            lang.target
          );
          return (
            <div key={`due-${att.itemId}-${shuffleSeed}`} className="surface-writing" style={{ borderRadius: 16 }}>
              <ShortTextExercise
                itemId={att.itemId}
                kind="recall"
                topicId={att.topicId}
                unitId={u.id}
                contextId={lang.id}
                eyebrow={`Recall ${idx + 1}`}
                lastStatusHint={hint}
                freshReviewMode
                meaning={lang.meaning}
                contextPrompt={lang.recall_prompt}
                fullExampleSentence={lang.example}
                canonicalAnswer={expected.canonical}
                acceptedAnswers={expected.accepted}
                explanation={lang.register}
                bookmarkType="vocabulary"
                bookmarkTitle={lang.target}
              />
            </div>
          );
        }

        const prec = u.precision.find((p) => p.id === att.itemId);
        if (prec) {
          return (
            <div key={`due-${att.itemId}-${shuffleSeed}`} className="surface-writing" style={{ borderRadius: 16 }}>
              <ShortTextExercise
                itemId={prec.id}
                kind="precision"
                topicId={att.topicId}
                unitId={u.id}
                eyebrow={`Precision ${idx + 1}`}
                lastStatusHint={hint}
                freshReviewMode
                contextPrompt={prec.prompt}
                canonicalAnswer={prec.answer}
                acceptedAnswers={prec.accepted_answers}
                explanation={prec.note}
              />
            </div>
          );
        }

        const rw = u.rewrites.find((r) => r.id === att.itemId);
        if (rw) {
          return (
            <div key={`due-${att.itemId}-${shuffleSeed}`} className="surface-writing" style={{ borderRadius: 16 }}>
              <SentenceEditor
                itemId={rw.id}
                kind="rewrite"
                topicId={att.topicId}
                unitId={u.id}
                contextId={rw.language_id}
                eyebrow={`Rewrite ${idx + 1}`}
                lastStatusHint={hint}
                freshReviewMode
                originalPrompt={rw.prompt}
                cue={rw.cue}
                modelAnswer={rw.answer}
                guidance={rw.note}
              />
            </div>
          );
        }
      }
    }

    return null;
  };

  const dueRecallContextIds = useMemo(() => {
    const ids = new Set<string>();
    for (const att of summary.dueExercises) {
      if (att.kind === 'recall') {
        ids.add(att.itemId.replace(/-(RECALL|REV)$/i, ''));
      }
    }
    return ids;
  }, [summary.dueExercises]);

  const dueVocabCards = useMemo(
    () => summary.dueVocab.filter((m) => !dueRecallContextIds.has(m.contextId)),
    [summary.dueVocab, dueRecallContextIds]
  );

  const practiceVocabDeck = useMemo(() => {
    const now = Date.now();
    const list = Object.values(snapshot.mastery);
    return [...list]
      .sort((a, b) => {
        const aScore = (a.nextReviewAt <= now ? -1000 : 0) + (a.correctCount - a.wrongCount * 2);
        const bScore = (b.nextReviewAt <= now ? -1000 : 0) + (b.correctCount - b.wrongCount * 2);
        return aScore - bScore;
      })
      .slice(0, 12);
  }, [snapshot.mastery, shuffleSeed]);

  const practiceTransferDeck = useMemo(() => {
    const studiedSet = new Set(Object.keys(snapshot.mastery));
    const prioritized = transfers.filter((t) => studiedSet.has(t.target_context_id));
    const source = prioritized.length >= 5 ? prioritized : transfers;
    const offset = (shuffleSeed * 7) % Math.max(1, source.length);
    return source.slice(offset, offset + 6);
  }, [transfers, snapshot.mastery, shuffleSeed]);

  const dueExerciseCards = summary.dueExercises
    .map((att, idx) => renderDueAttemptCard(att, idx))
    .filter(Boolean);

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Review</h1>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="segmented">
            <button type="button" className={mode === 'due' ? 'active' : ''} onClick={() => setMode('due')}>
              Due today ({summary.totalDue})
            </button>
            <button
              type="button"
              className={mode === 'exercises' ? 'active' : ''}
              onClick={() => setMode('exercises')}
            >
              Exercises
            </button>
            <button type="button" className={mode === 'notes' ? 'active' : ''} onClick={() => setMode('notes')}>
              Notes
            </button>
          </div>
          {mode === 'exercises' && (
            <button type="button" onClick={() => setShuffleSeed((s) => s + 1)}>
              <RefreshCw size={14} />
              New set
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: UNIFIED DAILY REVIEW (FRESH CARDS — NO PAST ANSWERS SHOWN) */}
      {mode === 'due' && (
        <div className="stack-lg">
          {summary.totalDue === 0 ? (
            <div className="card stack-sm">
              <h3>You have nothing to review today.</h3>
              <p className="muted" style={{ fontSize: 14.5 }}>
                All scheduled Speaking, Writing, vocabulary, and notes are caught up.
              </p>
            </div>
          ) : (
            <>
              {/* 1. Speaking Review Cards (fresh front -> flip to saved AI feedback) */}
              {summary.dueSpeakingReview.length > 0 && (
                <section className="stack-md">
                  <div className="eyebrow">Speaking due today</div>
                  {summary.dueSpeakingReview.map((item) => (
                    <SpeakingReviewCard
                      key={item.queue_id}
                      item={item}
                      onGotIt={() => removeSpeakingReview(item.queue_id)}
                      onUpdatedFeedback={async (updated) => {
                        await saveSpeakingFeedbackBatch({ [item.queue_id]: updated });
                        await pushSpeakingReview({
                          ...item,
                          last_status: updated.status,
                          saved_feedback: updated,
                        });
                      }}
                    />
                  ))}
                </section>
              )}

              {/* 2. Writing & Vocabulary Exercises due today (starts blank!) */}
              {(dueExerciseCards.length > 0 || dueVocabCards.length > 0) && (
                <section className="stack-md">
                  <div className="eyebrow">Writing & vocabulary due today</div>
                  {dueExerciseCards}
                  {dueVocabCards.map((m, idx) => {
                    const occ = contextMap[m.contextId];
                    if (!occ) return null;
                    const tid = topicIdByName[occ.topic.toLowerCase()] || m.topicId;
                    const expected = extractExpectedRecallAnswer(
                      occ.example,
                      occ.recall_prompt,
                      occ.surface_answer,
                      occ.target
                    );
                    return (
                      <div key={`due-v-${m.contextId}-${shuffleSeed}`} className="surface-writing" style={{ borderRadius: 16 }}>
                        <ShortTextExercise
                          itemId={`${m.contextId}-REV`}
                          kind="recall"
                          topicId={tid}
                          unitId={occ.unit_id}
                          contextId={occ.id}
                          eyebrow={`Vocabulary ${idx + 1}`}
                          freshReviewMode
                          meaning={occ.meaning}
                          contextPrompt={occ.recall_prompt}
                          fullExampleSentence={occ.example}
                          canonicalAnswer={expected.canonical}
                          acceptedAnswers={expected.accepted}
                          explanation={occ.register}
                          bookmarkType="vocabulary"
                          bookmarkTitle={occ.target}
                        />
                      </div>
                    );
                  })}
                </section>
              )}

              {/* 3. Notes due today (minimalist — no +0/+1/+3... pills) */}
              {(summary.dueSpaced.length > 0 || summary.dueNotes.length > 0) && (
                <section className="stack-md">
                  <div className="eyebrow">Notes due today</div>
                  <div className="stack-sm">
                    {summary.dueNotes.map((note) => (
                      <SpacedReviewCard
                        key={note.id}
                        tag={note.scope}
                        variant={
                          note.scope === 'speaking'
                            ? 'speaking'
                            : note.scope === 'general' || note.scope === 'learned'
                            ? 'neutral'
                            : 'writing'
                        }
                        title={note.title}
                        body={note.content}
                        stageIndex={note.reviewStageIndex ?? 0}
                        nextDueDate={note.nextReviewDate ?? todayKey}
                        todayKey={todayKey}
                        onReview={() => reviewNote(note.id)}
                        onSnooze={() => snoozeNote(note.id)}
                        onDelete={() => removeNote(note.id)}
                      />
                    ))}
                    {summary.dueSpaced.map((item) => (
                      <SpacedReviewCard
                        key={item.id}
                        tag="note"
                        body={item.text}
                        stageIndex={item.stageIndex}
                        nextDueDate={item.nextDueDate}
                        todayKey={todayKey}
                        onReview={() => reviewSpacedItem(item.id)}
                        onSnooze={() => snoozeSpacedItem(item.id)}
                        onDelete={() => removeSpacedItem(item.id)}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: ANYTIME INTERACTIVE EXERCISES */}
      {mode === 'exercises' && (
        <div className="stack-lg">
          {summary.dueSpeakingReview.length > 0 && (
            <section className="stack-md">
              <div className="eyebrow">Speaking review queue</div>
              {summary.dueSpeakingReview.map((item) => (
                <SpeakingReviewCard
                  key={item.queue_id}
                  item={item}
                  onGotIt={() => removeSpeakingReview(item.queue_id)}
                  onUpdatedFeedback={async (updated) => {
                    await saveSpeakingFeedbackBatch({ [item.queue_id]: updated });
                    await pushSpeakingReview({
                      ...item,
                      last_status: updated.status,
                      saved_feedback: updated,
                    });
                  }}
                />
              ))}
            </section>
          )}

          {dueExerciseCards.length > 0 && (
            <section className="stack-md">
              <div className="eyebrow">Marked to revisit & missed exercises</div>
              {dueExerciseCards}
            </section>
          )}

          <section className="stack-md">
            <div className="eyebrow">Vocabulary retrieval</div>
            {practiceVocabDeck.length === 0 ? (
              <div className="card">
                <p className="muted">
                  Study or match expressions inside any unit to build your retrieval deck.
                </p>
              </div>
            ) : (
              practiceVocabDeck.map((m, idx) => {
                const occ = contextMap[m.contextId];
                if (!occ) return null;
                const tid = topicIdByName[occ.topic.toLowerCase()] || m.topicId;
                const expected = extractExpectedRecallAnswer(
                  occ.example,
                  occ.recall_prompt,
                  occ.surface_answer,
                  occ.target
                );
                return (
                  <ShortTextExercise
                    key={`ex-v-${m.contextId}-${shuffleSeed}`}
                    itemId={`${m.contextId}-REV`}
                    kind="recall"
                    topicId={tid}
                    unitId={occ.unit_id}
                    contextId={occ.id}
                    eyebrow={String(idx + 1)}
                    freshReviewMode
                    meaning={occ.meaning}
                    contextPrompt={occ.recall_prompt}
                    fullExampleSentence={occ.example}
                    canonicalAnswer={expected.canonical}
                    acceptedAnswers={expected.accepted}
                    explanation={occ.register}
                    bookmarkType="vocabulary"
                    bookmarkTitle={occ.target}
                  />
                );
              })
            )}
          </section>

          <section className="stack-md">
            <div className="eyebrow">Cross-topic transfer</div>
            {practiceTransferDeck.map((tr, idx) => {
              const occ = contextMap[tr.target_context_id];
              const tid = occ ? topicIdByName[occ.topic.toLowerCase()] || 'SE' : 'SE';
              return (
                <SentenceEditor
                  key={`ex-t-${tr.id}-${shuffleSeed}`}
                  itemId={tr.id}
                  kind="transfer"
                  topicId={tid}
                  unitId={tr.unit_id}
                  contextId={tr.target_context_id}
                  targetLabel={occ?.target}
                  eyebrow={String(idx + 1)}
                  badgeText={`New context: ${tr.new_context}`}
                  freshReviewMode
                  originalPrompt={tr.prompt}
                  cue={tr.optional_cue || occ?.target}
                  hideCueByDefault={tr.cue_mode === 'uncued'}
                  modelAnswer={tr.example_answer}
                  guidance={tr.assessment_guidance}
                />
              );
            })}
          </section>
        </div>
      )}

      {/* TAB 3: NOTES SCHEDULE */}
      {mode === 'notes' && <SpacedRepetitionPanel showFilters={true} />}
    </div>
  );
}
