import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  extractExpectedRecallAnswer,
  loadCompleteContextIndex,
  loadTransferPractice,
} from '../data/curriculumLoader';
import { useLearner } from '../context/LearnerContext';
import { getLocalDateKey, SR_INTERVALS } from '../data/learnerDb';
import type { ContextOccurrence, TopicMeta, TransferPracticeItem } from '../types/curriculum';
import { ShortTextExercise } from '../components/exercises/ShortTextExercise';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { SpacedRepetitionPanel } from './SpacedRepetitionPage';

export function ReviewPage({ topics }: { topics: TopicMeta[] }) {
  const { snapshot } = useLearner();
  const [mode, setMode] = useState<'spaced' | 'vocab' | 'transfer'>('spaced');
  const todayKey = getLocalDateKey();
  const dueSpaced = useMemo(
    () =>
      snapshot.spacedItems.filter(
        (it) => it.stageIndex < SR_INTERVALS.length && it.nextDueDate <= todayKey
      ),
    [snapshot.spacedItems, todayKey]
  );
  const [contextMap, setContextMap] = useState<Record<string, ContextOccurrence>>({});
  const [transfers, setTransfers] = useState<TransferPracticeItem[]>([]);
  const [shuffleSeed, setShuffleSeed] = useState(0);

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

  const topicIdByName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of topics) map[t.key.toLowerCase()] = t.topic_id;
    return map;
  }, [topics]);

  // Prioritize due or struggling studied vocabulary items
  const reviewQueue = useMemo(() => {
    const now = Date.now();
    const list = Object.values(snapshot.mastery);
    return [...list]
      .sort((a, b) => {
        const aScore = (a.nextReviewAt <= now ? -1000 : 0) + (a.correctCount - a.wrongCount * 2);
        const bScore = (b.nextReviewAt <= now ? -1000 : 0) + (b.correctCount - b.wrongCount * 2);
        return aScore - bScore;
      })
      .slice(0, 15);
  }, [snapshot.mastery, shuffleSeed]);

  // Sample cross-topic transfer drills (preferring ones linked to studied contexts, or general mix)
  const transferQueue = useMemo(() => {
    const studiedSet = new Set(Object.keys(snapshot.mastery));
    const prioritized = transfers.filter((t) => studiedSet.has(t.target_context_id));
    const source = prioritized.length >= 5 ? prioritized : transfers;
    const offset = (shuffleSeed * 7) % Math.max(1, source.length);
    return source.slice(offset, offset + 8);
  }, [transfers, snapshot.mastery, shuffleSeed]);

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Review</h1>
        </div>
        <div className="row">
          <div className="segmented">
            <button type="button" className={mode === 'spaced' ? 'active' : ''} onClick={() => setMode('spaced')}>
              Spaced Repetition ({dueSpaced.length})
            </button>
            <button type="button" className={mode === 'vocab' ? 'active' : ''} onClick={() => setMode('vocab')}>
              Vocabulary Retrieval ({reviewQueue.length})
            </button>
            <button type="button" className={mode === 'transfer' ? 'active' : ''} onClick={() => setMode('transfer')}>
              Cross-Topic Transfer
            </button>
          </div>
          <button type="button" onClick={() => setShuffleSeed((s) => s + 1)}>
            <RefreshCw size={14} />
            New set
          </button>
        </div>
      </div>

      {mode === 'spaced' && <SpacedRepetitionPanel showFilters={true} />}

      {mode === 'vocab' && (
        <div className="stack-md">
          {reviewQueue.length === 0 ? (
            <div className="card stack-sm">
              <h3>Your retrieval queue is empty</h3>
              <p className="muted">
                Open any unit in <strong>Topics</strong> and study or match expressions to populate your spaced review deck—or switch to <strong>Cross-Topic Transfer</strong> above to practice immediately.
              </p>
            </div>
          ) : (
            reviewQueue.map((m, idx) => {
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
                  key={`${m.contextId}-${shuffleSeed}`}
                  itemId={`${m.contextId}-REV`}
                  kind="recall"
                  topicId={tid}
                  unitId={occ.unit_id}
                  contextId={occ.id}
                  eyebrow={String(idx + 1)}
                  meaning={occ.meaning}
                  contextPrompt={occ.recall_prompt}
                  canonicalAnswer={expected.canonical}
                  acceptedAnswers={expected.accepted}
                  explanation={occ.register}
                  bookmarkType="vocabulary"
                  bookmarkTitle={occ.target}
                />
              );
            })
          )}
        </div>
      )}

      {mode === 'transfer' && (
        <div className="stack-md">
          {transferQueue.map((tr, idx) => {
            const occ = contextMap[tr.target_context_id];
            const tid = occ ? topicIdByName[occ.topic.toLowerCase()] || 'SE' : 'SE';
            return (
              <SentenceEditor
                key={`${tr.id}-${shuffleSeed}`}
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
        </div>
      )}
    </div>
  );
}
