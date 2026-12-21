/**
 * WritingSentenceBatchSection.tsx
 *
 * Batched Gemini AI drill section for Writing Practice:
 *  - Unit Rewrites (`kind: 'rewrite'`)
 *  - Unit Transfers (`kind: 'transfer'`)
 *  - Topic Reading Construct Practice (`kind: 'source_rewrite'`)
 *
 * Workflow:
 *  - Write all answers first -> click ONE "Check All" button at the bottom.
 *  - NO manual self-check buttons (Gemini evaluates grammar, collocation, register, and requirements).
 *  - Any `needs_polish` or `works_missing_target` item is automatically pushed to `writingReviewQueue`
 *    where it behaves as a fresh-test flip card (just like Speaking Review Cards).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, FolderPlus, Lightbulb, RotateCcw, Sparkles } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import type { WritingReviewQueueItem, WritingSentenceFeedback } from '../../types/writingAi';
import { gradeWritingSentenceBatch } from '../../utils/writingGrader';
import { WritingSentenceFeedbackBox } from '../WritingFeedbackBox';
import { BearProgressBar } from '../BearProgressBar';
import { DictateButton, stopAllDictation } from '../DictateButton';
import { playCorrect } from '../../utils/soundEngine';

export interface WritingBatchItem {
  itemId: string;
  eyebrow: string;
  badgeText?: string;
  prompt: string;
  cue?: string;
  hideCueByDefault?: boolean;
  modelAnswer: string;
  guidance?: string;
  criteria?: string[];
  contextId?: string;
  targetLabel?: string;
}

interface WritingSentenceBatchSectionProps {
  kind: 'rewrite' | 'transfer' | 'source_rewrite';
  topicId: string;
  topicTitle: string;
  unitId?: string;
  items: WritingBatchItem[];
}

export function WritingSentenceBatchSection({
  kind,
  topicId,
  topicTitle,
  unitId,
  items,
}: WritingSentenceBatchSectionProps) {
  const {
    snapshot,
    logAttempt,
    clearAttempts,
    markMastery,
    upsertPortfolio,
    isSaved,
    toggleSaved,
    saveWritingSentenceFeedbackBatch,
    clearWritingSentenceFeedbackKeys,
    pushWritingReview,
    removeWritingReview,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();

  const jobId = `wr-batch:${kind}:${topicId}:${unitId || 'topic'}`;
  const activeJob = activeGradingJobs.find((j) => j.id === jobId);

  const draftStorageKey = `drafts:${jobId}`;
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    let savedDrafts: Record<string, string> = {};
    try {
      const raw = sessionStorage.getItem(draftStorageKey);
      if (raw) savedDrafts = JSON.parse(raw) || {};
    } catch {
      // ignore
    }
    const init: Record<string, string> = {};
    for (const it of items) {
      init[it.itemId] = savedDrafts[it.itemId] ?? snapshot.attempts[it.itemId]?.answer ?? '';
    }
    return init;
  });

  useEffect(() => {
    try {
      const hasAny = Object.values(drafts).some((v) => v && v.trim().length > 0);
      if (hasAny) sessionStorage.setItem(draftStorageKey, JSON.stringify(drafts));
      else sessionStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  }, [drafts, draftStorageKey]);
  const [interims, setInterims] = useState<Record<string, string>>({});
  const [revealedCues, setRevealedCues] = useState<Record<string, boolean>>({});
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reviewSet = useMemo(
    () => new Set((snapshot.writingReviewQueue || []).map((q) => q.queue_id)),
    [snapshot.writingReviewQueue]
  );

  const handleCheckAll = async () => {
    stopAllDictation();
    setChecking(true);
    setError(null);
    const label =
      kind === 'transfer'
        ? 'Grading transfers...'
        : kind === 'source_rewrite'
        ? 'Grading constructs...'
        : 'Grading rewrites...';
    const snapshotDrafts = { ...drafts };
    const snapshotCues = { ...revealedCues };
    try {
      await runGradingJob(jobId, 'writing', label, async () => {
        const results = await gradeWritingSentenceBatch(
          items.map((it) => ({
            item_id: it.itemId,
            task_type: kind,
            prompt: it.prompt,
            cue: it.cue,
            new_context: it.badgeText,
            criteria: it.criteria,
            model_answer: it.modelAnswer,
            user_answer: snapshotDrafts[it.itemId] || '',
          }))
        );

        const fbMap: Record<string, WritingSentenceFeedback> = {};
        let accurateCount = 0;

        for (const res of results) {
          const it = items.find((x) => x.itemId === res.item_id);
          if (!it) continue;
          fbMap[it.itemId] = res;
          if (res.status === 'accurate') accurateCount++;

          if (res.status !== 'missing') {
            const isAccurate = res.status === 'accurate';
            const isClose = res.status === 'works_missing_target';
            await logAttempt({
              itemId: it.itemId,
              kind,
              topicId,
              unitId,
              correct: isAccurate,
              assisted: isClose || Boolean(it.hideCueByDefault && snapshotCues[it.itemId]),
              answer: snapshotDrafts[it.itemId] || '',
              rating: isAccurate ? 'correct' : isClose ? 'close' : 'revisit',
            });

            if (it.contextId) {
              await markMastery({
                contextId: it.contextId,
                topicId,
                unitId: unitId || `${topicId}-READING`,
                target: it.targetLabel || it.cue || it.itemId,
                minStage: isAccurate ? 4 : isClose ? 3 : 2,
                outcome: isAccurate ? 'correct' : isClose ? 'assisted' : 'wrong',
              });
            }

            if (res.status === 'needs_polish' || res.status === 'works_missing_target') {
              const qItem: WritingReviewQueueItem = {
                queue_id: `${kind}::${it.itemId}`,
                kind,
                topicId,
                topicTitle,
                unitId,
                contextId: it.contextId,
                item_id: it.itemId,
                prompt: it.prompt,
                cue: it.cue,
                badgeText: it.badgeText,
                guidance: it.guidance,
                criteria: it.criteria,
                model_answer: it.modelAnswer,
                last_status: res.status,
                saved_feedback: res,
                pushed_at: new Date().toISOString(),
              };
              await pushWritingReview(qItem);
            }
          }
        }

        await saveWritingSentenceFeedbackBatch(fbMap);
        if (accurateCount > 0) playCorrect();
        showToast('Writing feedback ready & saved');
      });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setChecking(false);
    }
  };

  const handleResetAll = async () => {
    stopAllDictation();
    const ids = items.map((i) => i.itemId);
    await clearWritingSentenceFeedbackKeys(ids);
    await clearAttempts(ids);
    setDrafts({});
    try {
      sessionStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  };

  return (
    <div className="stack-md">
      {items.map((it) => {
        const fb = snapshot.writingSentenceFeedback?.[it.itemId];
        const queueId = `${kind}::${it.itemId}`;
        const inRev = reviewSet.has(queueId);
        const saved = isSaved('grammar', it.itemId);
        const cueVisible = !it.hideCueByDefault || Boolean(revealedCues[it.itemId]) || Boolean(fb);
        const draftVal = drafts[it.itemId] ?? '';
        const wordCount = draftVal.trim().split(/\s+/).filter(Boolean).length;

        return (
          <div key={it.itemId} className="exercise-box">
            <div className="row-between" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="eyebrow">{it.eyebrow}</span>
                {it.badgeText && <span className="pill">{it.badgeText}</span>}
              </div>
              <button
                type="button"
                className="ghost"
                style={{ padding: 5 }}
                onClick={() =>
                  toggleSaved({
                    type: 'grammar',
                    id: it.itemId,
                    title: it.cue || it.prompt.slice(0, 60),
                    subtitle: it.prompt,
                    topicId,
                    unitId,
                  })
                }
                title={saved ? 'Remove from Collection' : 'Save to Collection'}
              >
                <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
              </button>
            </div>

            <p style={{ fontSize: 15.5, fontWeight: 600, lineHeight: 1.55 }}>{it.prompt}</p>

            {it.cue && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {cueVisible ? (
                  <>
                    <span className="eyebrow" style={{ fontSize: 10 }}>
                      Cue
                    </span>
                    <span className="pill pill-purple">{it.cue}</span>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: '4px 10px', fontSize: 12.5 }}
                    onClick={() =>
                      setRevealedCues((prev) => ({ ...prev, [it.itemId]: true }))
                    }
                  >
                    <Lightbulb size={13} />
                    Reveal optional cue
                  </button>
                )}
              </div>
            )}

            <textarea
              rows={2}
              value={draftVal}
              onChange={(e) =>
                setDrafts((prev) => ({ ...prev, [it.itemId]: e.target.value }))
              }
              placeholder="Write your sentence here..."
              style={{ width: '100%', resize: 'vertical' }}
            />

            {interims[it.itemId] && (
              <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
                Hearing: {interims[it.itemId]}...
              </div>
            )}

            <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="row" style={{ gap: 8 }}>
                <DictateButton
                  compact
                  onInterimChange={(txt) =>
                    setInterims((prev) => ({ ...prev, [it.itemId]: txt }))
                  }
                  onTranscriptCommit={(chunk) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [it.itemId]: prev[it.itemId]?.trim()
                        ? `${prev[it.itemId].trim()} ${chunk}`
                        : chunk,
                    }))
                  }
                />
                {wordCount > 0 && (
                  <span className="muted" style={{ fontSize: 12 }}>
                    {wordCount} words
                  </span>
                )}
              </div>

              {draftVal.trim() && (
                <button
                  type="button"
                  className="ghost"
                  onClick={async () => {
                    await upsertPortfolio({
                      id: `rewrite:${it.itemId}`,
                      kind: 'rewrite',
                      promptId: it.itemId,
                      promptText: it.cue ? `${it.prompt} [${it.cue}]` : it.prompt,
                      topicId,
                      unitId,
                      text: draftVal.trim(),
                      wordCount,
                      selfNotes: it.guidance || it.modelAnswer,
                    });
                    playCorrect();
                    showToast('Saved to Portfolio (Rewrite)');
                  }}
                >
                  <FolderPlus size={14} />
                  Save to Portfolio
                </button>
              )}
            </div>

            {fb && (
              <WritingSentenceFeedbackBox
                feedback={fb}
                modelAnswer={it.modelAnswer}
                guidance={it.guidance}
                inReview={inRev}
                noteContext={{
                  noteId: `wr-fb:${queueId}`,
                  topicId,
                  unitId,
                  title: `${topicTitle} — ${it.cue || it.eyebrow}`,
                  prompt: it.prompt,
                }}
                onToggleReview={() => {
                  if (inRev) {
                    removeWritingReview(queueId);
                  } else {
                    pushWritingReview({
                      queue_id: queueId,
                      kind,
                      topicId,
                      topicTitle,
                      unitId,
                      contextId: it.contextId,
                      item_id: it.itemId,
                      prompt: it.prompt,
                      cue: it.cue,
                      badgeText: it.badgeText,
                      guidance: it.guidance,
                      criteria: it.criteria,
                      model_answer: it.modelAnswer,
                      last_status: fb.status,
                      saved_feedback: fb,
                      pushed_at: new Date().toISOString(),
                    });
                  }
                }}
              />
            )}
          </div>
        );
      })}

      {error && (
        <div
          className="card-flat"
          style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13.5 }}
        >
          {error}
        </div>
      )}

      {activeJob && (
        <BearProgressBar
          kind="writing"
          progress={activeJob.progress}
          label={activeJob.label}
          done={activeJob.done}
        />
      )}

      <div className="row-between">
        <button type="button" className="ghost" onClick={handleResetAll}>
          <RotateCcw size={14} />
          Reset all
        </button>
        <button
          type="button"
          className="primary"
          disabled={checking || Boolean(activeJob && !activeJob.done)}
          onClick={handleCheckAll}
        >
          <Sparkles size={15} />
          {checking || (activeJob && !activeJob.done) ? 'Grading in background...' : 'Check All'}
        </button>
      </div>
    </div>
  );
}
