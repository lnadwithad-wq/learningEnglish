/**
 * ReviewPage.tsx
 *
 * Unified Daily Review hub:
 *  - Due today: pools EVERYTHING due right now into one clean session:
 *      1) Interactive Exercises (missed / marked "Revisit in Review" / scheduled
 *         Recall, Precision, Rewrites, Transfer, Construct Practice + due Vocabulary)
 *      2) Notes & "What else I learned today" (+0, +1, +3, +7, +14, +30)
 *  - Exercises: interactive exercise deck (Vocabulary retrieval + Cross-topic transfer + due drills)
 *  - Notes & learned: full spaced schedule (+0, +1, +3, +7, +14, +30) for all Notebook notes & extra items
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
import { getDailyReviewSummary, getLocalDateKey } from '../data/learnerDb';
import type {
  ContextOccurrence,
  NormalizedTopicOverlay,
  TopicMeta,
  TransferPracticeItem,
} from '../types/curriculum';
import { ShortTextExercise } from '../components/exercises/ShortTextExercise';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { SpacedRepetitionPanel, SpacedReviewCard } from './SpacedRepetitionPage';

export function ReviewPage({ topics }: { topics: TopicMeta[] }) {
  const {
    snapshot,
    reviewSpacedItem,
    snoozeSpacedItem,
    removeSpacedItem,
    reviewNote,
    snoozeNote,
    removeNote,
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

  // Lazily load topic overlays for any topic that has due Precision / Rewrite / Construct attempts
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

  // Resolve any due exercise attempt into a real interactive exercise card
  const renderDueAttemptCard = (
    att: (typeof summary.dueExercises)[number],
    idx: number
  ): React.ReactNode => {
    // 1. Transfer exercise
    if (att.kind === 'transfer') {
      const tr = transferById.get(att.itemId);
      if (tr) {
        const occ = contextMap[tr.target_context_id];
        return (
          <SentenceEditor
            key={`due-${att.itemId}-${shuffleSeed}`}
            itemId={tr.id}
            kind="transfer"
            topicId={att.topicId}
            unitId={tr.unit_id}
            contextId={tr.target_context_id}
            targetLabel={occ?.target}
            eyebrow={`Transfer ${idx + 1}`}
            badgeText={`New context: ${tr.new_context}`}
            originalPrompt={tr.prompt}
            cue={tr.optional_cue || occ?.target}
            hideCueByDefault={tr.cue_mode === 'uncued'}
            modelAnswer={tr.example_answer}
            guidance={tr.assessment_guidance}
          />
        );
      }
    }

    // 2. Topic overlay lookup (Recall, Precision, Rewrites, Construct Practice, Knowledge Check)
    const ov = overlaysByTopic[att.topicId];
    if (ov) {
      // Construct Practice (source_rewrite)
      const sr = ov.sourceRewrites.find((r) => r.id === att.itemId);
      if (sr) {
        return (
          <SentenceEditor
            key={`due-${att.itemId}-${shuffleSeed}`}
            itemId={sr.id}
            kind="source_rewrite"
            topicId={att.topicId}
            eyebrow={`Construct ${idx + 1}`}
            originalPrompt={sr.prompt}
            cue={sr.cue}
            hideCueByDefault={sr.hideCueByDefault}
            modelAnswer={sr.answer}
            guidance={sr.note}
            answerKind={sr.answerKind}
            criteria={sr.assessmentCriteria}
            referenceIllustration={sr.referenceFormIllustration}
          />
        );
      }

      for (const u of ov.units) {
        // Recall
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
            <ShortTextExercise
              key={`due-${att.itemId}-${shuffleSeed}`}
              itemId={att.itemId}
              kind="recall"
              topicId={att.topicId}
              unitId={u.id}
              contextId={lang.id}
              eyebrow={`Recall ${idx + 1}`}
              meaning={lang.meaning}
              contextPrompt={lang.recall_prompt}
              fullExampleSentence={lang.example}
              canonicalAnswer={expected.canonical}
              acceptedAnswers={expected.accepted}
              explanation={lang.register}
              bookmarkType="vocabulary"
              bookmarkTitle={lang.target}
            />
          );
        }

        // Precision
        const prec = u.precision.find((p) => p.id === att.itemId);
        if (prec) {
          return (
            <ShortTextExercise
              key={`due-${att.itemId}-${shuffleSeed}`}
              itemId={prec.id}
              kind="precision"
              topicId={att.topicId}
              unitId={u.id}
              eyebrow={`Precision ${idx + 1}`}
              contextPrompt={prec.prompt}
              canonicalAnswer={prec.answer}
              acceptedAnswers={prec.accepted_answers}
              explanation={prec.note}
            />
          );
        }

        // Unit Rewrites
        const rw = u.rewrites.find((r) => r.id === att.itemId);
        if (rw) {
          return (
            <SentenceEditor
              key={`due-${att.itemId}-${shuffleSeed}`}
              itemId={rw.id}
              kind="rewrite"
              topicId={att.topicId}
              unitId={u.id}
              contextId={rw.language_id}
              eyebrow={`Rewrite ${idx + 1}`}
              originalPrompt={rw.prompt}
              cue={rw.cue}
              modelAnswer={rw.answer}
              guidance={rw.note}
            />
          );
        }
      }
    }

    return null;
  };

  // Deduplicate due vocabulary against already-rendered due Recall items
  const dueRecallContextIds = useMemo(() => {
    const ids = new Set<string>();
    for (const att of summary.dueExercises) {
      if (att.kind === 'recall') {
        const clean = att.itemId.replace(/-(RECALL|REV)$/i, '');
        ids.add(clean);
      }
    }
    return ids;
  }, [summary.dueExercises]);

  const dueVocabCards = useMemo(
    () => summary.dueVocab.filter((m) => !dueRecallContextIds.has(m.contextId)),
    [summary.dueVocab, dueRecallContextIds]
  );

  // Full interactive drill deck for the "Exercises" tab (even when today's queue is done)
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

      {/* TAB 1: UNIFIED DAILY REVIEW (EVERYTHING DUE TODAY POOLED TOGETHER) */}
      {mode === 'due' && (
        <div className="stack-lg">
          {summary.totalDue === 0 ? (
            <div className="card stack-sm">
              <h3>You have nothing to review today.</h3>
              <p className="muted" style={{ fontSize: 14.5 }}>
                All scheduled exercises, vocabulary, notes, and extra items are caught up. Switch to{' '}
                <strong>Exercises</strong> anytime if you'd like extra retrieval practice.
              </p>
            </div>
          ) : (
            <>
              {/* 1. Due Interactive Exercises (Recall, Precision, Rewrites, Transfer, Constructs, Vocab) */}
              {(dueExerciseCards.length > 0 || dueVocabCards.length > 0) && (
                <section className="stack-md">
                  <div className="eyebrow">Exercises due today</div>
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
                      <ShortTextExercise
                        key={`due-v-${m.contextId}-${shuffleSeed}`}
                        itemId={`${m.contextId}-REV`}
                        kind="recall"
                        topicId={tid}
                        unitId={occ.unit_id}
                        contextId={occ.id}
                        eyebrow={`Vocabulary ${idx + 1}`}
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
                  })}
                </section>
              )}

              {/* 2. Notes due today (+0 +1 +3 +7 +14 +30) */}
              {(summary.dueSpaced.length > 0 || summary.dueNotes.length > 0) && (
                <section className="stack-md">
                  <div className="eyebrow">Notes due today</div>
                  <div className="stack-sm">
                    {summary.dueNotes.map((note) => (
                      <SpacedReviewCard
                        key={note.id}
                        tag={note.scope}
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

      {/* TAB 2: PURE INTERACTIVE EXERCISES (ANYTIME PRACTICE) */}
      {mode === 'exercises' && (
        <div className="stack-lg">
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

      {/* TAB 3: ALL SCHEDULED NOTES & "WHAT ELSE I LEARNED" */}
      {mode === 'notes' && <SpacedRepetitionPanel showFilters={true} />}
    </div>
  );
}
