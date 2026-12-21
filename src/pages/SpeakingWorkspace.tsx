/**
 * SpeakingWorkspace.tsx
 *
 * Khan-style sticky-sidebar study workspace for BOTH:
 *  - Speaking Part 1 (51 topics, 8 structured sections)
 *  - Speaking Part 2 (49 cue cards: Overview, Parts 1..N, Error Correction, Context Transfer, Full 2-Minute Speaking)
 *
 * Dressed in ultra-sheer blush-beige (`speaking-theme`), sharing the pinned bottom-left
 * Today's study + Sound footer and soft sage-green 4-segment rectangular progress bars.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookA,
  Bookmark,
  BookOpen,
  BookPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderPlus,
  Layers,
  Mic,
  NotebookPen,
  PenLine,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { loadSpeakingFile, stripParentheticalSubject } from '../data/speakingLoader';
import { useLearner } from '../context/LearnerContext';
import type {
  Sp1TopicData,
  Sp2CardData,
  SpeakingAiFeedback,
  SpeakingContextTransferItem,
  SpeakingErrorCorrectionItem,
  SpeakingExerciseBlock,
  SpeakingGapFillItem,
  SpeakingManifestItem,
  SpeakingMatchItem,
  SpeakingPromptItem,
  SpeakingReconstructionItem,
  SpeakingReviewQueueItem,
} from '../types/speaking';
import { SidebarFooter } from '../components/SidebarFooter';
import { PinkBattery } from '../components/PinkBattery';
import { SpeakButton } from '../components/SpeakButton';
import { DictateButton, stopAllDictation } from '../components/DictateButton';
import {
  VoiceRecordTranscribeButton,
  stopAllVoiceRecorders,
} from '../components/VoiceRecordTranscribeButton';
import { NoteEditor } from '../components/NoteEditor';
import { SpeakingFeedbackBox } from '../components/SpeakingFeedbackBox';
import { BearProgressBar } from '../components/BearProgressBar';
import { TopBarQuickTools } from '../components/TopBarQuickTools';
import { CustomVocabList } from '../components/CustomVocabList';
import {
  gradeErrorCorrection,
  gradeGapFill,
  gradeReconstruction,
} from '../utils/speakingLocalGrader';
import {
  gradeContextTransferBatch,
  gradeSpeakingPromptBatch,
} from '../utils/geminiGrader';
import { playCelebration, playCorrect, playScaleNote, playWrong } from '../utils/soundEngine';

/* =========================================================
   SPEAKING MATCHING BOARD (with Rounds, C3->C6 scale & applause)
   ========================================================= */
function shuffleList<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildSpeakingMatchColumns(items: SpeakingMatchItem[]) {
  let left = shuffleList(items);
  if (items.length > 2 && left.every((e, i) => e.id === items[i].id)) {
    left = [...left.slice(1), left[0]];
  }
  const right = shuffleList(items);
  if (right.length > 1) {
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i].id === right[i].id) {
        const swap = (i + 1) % right.length;
        [right[i], right[swap]] = [right[swap], right[i]];
      }
    }
  }
  return { left, right };
}

function SpeakingMatchingBoard({
  topicId,
  scopePrefix,
  items,
  activeRound,
  onRoundChange,
}: {
  topicId: string;
  scopePrefix: string;
  items: SpeakingMatchItem[];
  activeRound: number;
  onRoundChange: (round: number) => void;
}) {
  const { snapshot, logAttempt, clearAttempts, markMastery } = useLearner();
  const rounds = useMemo(() => {
    const rSet = Array.from(new Set(items.map((i) => i.round ?? 1))).sort((a, b) => a - b);
    return rSet;
  }, [items]);

  const effectiveRound = rounds.includes(activeRound) ? activeRound : rounds[0] ?? 1;

  const roundItems = useMemo(
    () => items.filter((i) => (i.round ?? 1) === effectiveRound),
    [items, effectiveRound]
  );

  const [cols, setCols] = useState(() => buildSpeakingMatchColumns(roundItems));
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [selectedRight, setSelectedRight] = useState<string | null>(null);
  const [wrongPair, setWrongPair] = useState<{ leftId: string; rightId: string } | null>(null);
  const [missedIds, setMissedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setCols(buildSpeakingMatchColumns(roundItems));
    setSelectedLeft(null);
    setSelectedRight(null);
    setWrongPair(null);
    setMissedIds({});
  }, [scopePrefix, effectiveRound, roundItems]);

  const matchedMap = useMemo(() => {
    const saved: Array<{ id: string; at: number }> = [];
    for (const it of roundItems) {
      const att = snapshot.attempts[`${scopePrefix}:match:${it.id}`];
      if (att && att.answer === it.id) {
        saved.push({ id: it.id, at: att.updatedAt });
      }
    }
    saved.sort((a, b) => a.at - b.at);
    const map: Record<string, number> = {};
    saved.forEach((s, idx) => {
      map[s.id] = idx + 1;
    });
    return map;
  }, [snapshot.attempts, roundItems, scopePrefix]);

  const tryMatch = async (leftId: string, rightId: string) => {
    if (matchedMap[leftId] || matchedMap[rightId]) return;
    setSelectedLeft(null);
    setSelectedRight(null);

    if (leftId === rightId) {
      const prevCount = Object.keys(matchedMap).length;
      if (prevCount + 1 === roundItems.length) {
        playCelebration();
      } else {
        playScaleNote(prevCount, roundItems.length);
      }
      const matchedItem = roundItems.find((r) => r.id === leftId);
      await logAttempt({
        itemId: `${scopePrefix}:match:${leftId}`,
        kind: 'sp_matching',
        topicId,
        correct: !missedIds[leftId],
        assisted: false,
        answer: leftId,
        rating: 'correct',
      });
      if (matchedItem) {
        await markMastery({
          contextId: `sp-phrase:${topicId}:${matchedItem.id}`,
          topicId,
          unitId: topicId,
          target: matchedItem.phrase,
          meaning: matchedItem.meaning,
          minStage: 2,
          outcome: missedIds[leftId] ? 'assisted' : 'correct',
        });
      }
    } else {
      playWrong();
      setMissedIds((prev) => ({ ...prev, [leftId]: true }));
      setWrongPair({ leftId, rightId });
      window.setTimeout(() => setWrongPair(null), 460);
    }
  };

  const handleResetRound = async () => {
    await clearAttempts(roundItems.map((i) => `${scopePrefix}:match:${i.id}`));
    setCols(buildSpeakingMatchColumns(roundItems));
    setSelectedLeft(null);
    setSelectedRight(null);
    setMissedIds({});
  };

  const allDone = roundItems.length > 0 && Object.keys(matchedMap).length === roundItems.length;

  return (
    <div className="stack-md">
      <div className="row-between" style={{ gap: 10 }}>
        {rounds.length > 1 ? (
          <div className="segmented">
            {rounds.map((r) => (
              <button
                key={r}
                type="button"
                className={effectiveRound === r ? 'active' : ''}
                onClick={() => onRoundChange(r)}
              >
                Round {r}
              </button>
            ))}
          </div>
        ) : (
          <span className="muted" style={{ fontSize: 13.5 }}>
            Click a phrase and its meaning to lock the pair.
          </span>
        )}
        <div className="row" style={{ gap: 8 }}>
          {allDone && <span className="pill pill-green">All matched</span>}
          <button type="button" onClick={handleResetRound}>
            <RotateCcw size={14} />
            Reset
          </button>
        </div>
      </div>

      <div className="match-board">
        <div className="eyebrow">Phrases</div>
        <div className="eyebrow">Meanings</div>

        {cols.left.map((leftItem, idx) => {
          const rightItem = cols.right[idx];
          const leftNum = matchedMap[leftItem.id];
          const rightNum = rightItem ? matchedMap[rightItem.id] : undefined;
          return (
            <React.Fragment key={`${leftItem.id}-${rightItem?.id ?? idx}`}>
              <div
                role="button"
                tabIndex={leftNum ? -1 : 0}
                aria-disabled={Boolean(leftNum)}
                className={`match-card match-term ${leftNum ? 'matched' : ''} ${
                  selectedLeft === leftItem.id ? 'selected' : ''
                } ${wrongPair?.leftId === leftItem.id ? 'wrong' : ''}`}
                onClick={() => {
                  if (leftNum) return;
                  if (selectedRight) tryMatch(leftItem.id, selectedRight);
                  else setSelectedLeft((c) => (c === leftItem.id ? null : leftItem.id));
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>{leftItem.phrase}</span>
                  <SpeakButton text={leftItem.phrase} title="Listen to phrase" />
                </span>
                {leftNum && (
                  <span
                    className="pill pill-green"
                    style={{ flexShrink: 0, minWidth: 26, justifyContent: 'center', padding: '2px 7px' }}
                  >
                    {leftNum}
                  </span>
                )}
              </div>

              {rightItem ? (
                <div
                  role="button"
                  tabIndex={rightNum ? -1 : 0}
                  aria-disabled={Boolean(rightNum)}
                  className={`match-card ${rightNum ? 'matched' : ''} ${
                    selectedRight === rightItem.id ? 'selected' : ''
                  } ${wrongPair?.rightId === rightItem.id ? 'wrong' : ''}`}
                  onClick={() => {
                    if (rightNum) return;
                    if (selectedLeft) tryMatch(selectedLeft, rightItem.id);
                    else setSelectedRight((c) => (c === rightItem.id ? null : rightItem.id));
                  }}
                >
                  <span>{rightItem.meaning}</span>
                  {rightNum && (
                    <span
                      className="pill pill-green"
                      style={{ flexShrink: 0, minWidth: 26, justifyContent: 'center', padding: '2px 7px' }}
                    >
                      {rightNum}
                    </span>
                  )}
                </div>
              ) : (
                <div />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

/* =========================================================
   LOCAL VOICE/TYPED CARD (Gap-Fill, Error Correction, Reconstruction)
   ========================================================= */
function LocalVoiceCard({
  itemId,
  kind,
  topicId,
  topicTitle,
  eyebrow,
  prompt,
  cues,
  targetSentence,
  helperNote,
  allowSaveToCollection,
  allowSaveToPortfolio,
  checkFn,
}: {
  itemId: string;
  kind: 'sp_gap_fill' | 'sp_error_correction' | 'sp_reconstruction';
  topicId: string;
  topicTitle?: string;
  eyebrow: string;
  prompt: string;
  cues?: string[];
  targetSentence: string;
  helperNote?: string;
  allowSaveToCollection?: boolean;
  allowSaveToPortfolio?: boolean;
  checkFn: (val: string) => { passed: boolean; score: number };
}) {
  const {
    snapshot,
    logAttempt,
    clearAttempts,
    toggleSaved,
    isSaved,
    upsertPortfolio,
    showToast,
  } = useLearner();
  const saved = snapshot.attempts[itemId];

  const [value, setValue] = useState(() => saved?.answer ?? '');
  const [interim, setInterim] = useState('');
  const [checked, setChecked] = useState(() => Boolean(saved));
  const [passed, setPassed] = useState(() => Boolean(saved?.correct));

  const bookmarkId = `sp-sent:${itemId}`;
  const bookmarked = isSaved('vocabulary', bookmarkId);

  const handleSaveToPortfolio = async () => {
    const text = (value.trim() || targetSentence).trim();
    if (!text) return;
    const words = text.split(/\s+/).filter(Boolean).length;
    await upsertPortfolio({
      id: `sp-transfer:${itemId}`,
      kind: 'speaking_transfer',
      promptId: itemId,
      promptText: cues && cues.length > 0 ? `Reconstruction: ${cues.join(' / ')}` : prompt,
      topicId: topicTitle || topicId,
      text,
      wordCount: words,
      selfNotes: targetSentence ? `Target: ${targetSentence}` : undefined,
    });
    playCorrect();
    showToast('Saved to Portfolio (Speaking Transfer)');
  };

  const handleCheck = async () => {
    stopAllDictation();
    const res = checkFn(value);
    setChecked(true);
    setPassed(res.passed);
    if (res.passed) playCorrect();
    else playWrong();

    await logAttempt({
      itemId,
      kind,
      topicId,
      correct: res.passed,
      assisted: false,
      answer: value,
      rating: res.passed ? 'correct' : 'revisit',
    });
  };

  const handleReset = async () => {
    stopAllDictation();
    await clearAttempts([itemId]);
    setValue('');
    setInterim('');
    setChecked(false);
    setPassed(false);
  };

  return (
    <div className={`exercise-box ${checked ? (passed ? 'correct' : 'wrong') : ''}`}>
      <div className="row-between">
        <span className="eyebrow">{eyebrow}</span>
        <div className="row" style={{ gap: 6 }}>
          {checked && (
            <span className={`pill ${passed ? 'pill-green' : 'pill-rose'}`}>
              {passed ? 'Natural match' : 'Try again'}
            </span>
          )}
          {allowSaveToCollection && targetSentence && (
            <button
              type="button"
              className="ghost"
              style={{ padding: 5 }}
              onClick={() =>
                toggleSaved({
                  type: 'vocabulary',
                  id: bookmarkId,
                  title: targetSentence,
                  subtitle: topicTitle || 'Speaking sentence',
                  topicId,
                })
              }
              title={bookmarked ? 'Remove from Collection' : 'Save sentence to Collection'}
            >
              <Bookmark size={14} fill={bookmarked ? 'currentColor' : 'none'} />
            </button>
          )}
        </div>
      </div>

      {prompt && (
        <p style={{ fontSize: 15.5, fontWeight: 600, lineHeight: 1.6 }}>{prompt}</p>
      )}

      {cues && cues.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {cues.map((c, i) => (
            <span key={i} className="pill pill-rose" style={{ fontSize: 12 }}>
              {c}
            </span>
          ))}
        </div>
      )}

      <textarea
        rows={2}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={
          kind === 'sp_gap_fill'
            ? 'Speak the full sentence aloud (or type just the missing words)...'
            : 'Speak or type the complete natural sentence...'
        }
        style={{ width: '100%', resize: 'vertical' }}
      />

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Hearing: {interim}...
        </div>
      )}

      <div className="row-between" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <DictateButton
            compact
            label="Speak"
            onInterimChange={setInterim}
            onTranscriptCommit={(chunk) =>
              setValue((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
            }
          />
          {(checked || value.trim()) && (
            <button type="button" className="ghost" onClick={handleReset}>
              <RotateCcw size={14} />
              Reset
            </button>
          )}
          {allowSaveToPortfolio && value.trim() && (
            <button type="button" className="ghost" onClick={handleSaveToPortfolio}>
              <FolderPlus size={14} />
              Save to Portfolio
            </button>
          )}
        </div>
        <button
          type="button"
          className="primary"
          disabled={!value.trim()}
          onClick={handleCheck}
        >
          Check
        </button>
      </div>

      {checked && (
        <div
          className="card-flat stack-xs"
          style={{
            padding: '12px 14px',
            background: passed ? 'var(--green)' : 'var(--ivory)',
          }}
        >
          <div className="row-between" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 6 }}>
              {passed ? <Check size={15} color="#2A5C30" /> : <X size={15} color="#9E475B" />}
              <span className="eyebrow" style={{ fontSize: 10 }}>
                Target sentence
              </span>
            </div>
            <SpeakButton text={targetSentence} label="Listen" title="Listen to target sentence" />
          </div>
          <p style={{ fontWeight: 700, fontSize: 14.5, lineHeight: 1.55 }}>{targetSentence}</p>
          {helperNote && (
            <div className="muted" style={{ fontSize: 13 }}>
              {helperNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* =========================================================
   BATCHED CONTEXT TRANSFER SECTION (Gemini AI via .env / Secret)
   ========================================================= */
function ContextTransferBatchSection({
  manifestItem,
  items,
}: {
  manifestItem: SpeakingManifestItem;
  items: SpeakingContextTransferItem[];
}) {
  const {
    snapshot,
    logAttempt,
    saveSpeakingFeedbackBatch,
    clearSpeakingFeedbackKeys,
    pushSpeakingReview,
    removeSpeakingReview,
    upsertPortfolio,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();

  const jobId = `sp-ct:${manifestItem.id}`;
  const activeJob = activeGradingJobs.find((j) => j.id === jobId);

  const flatRows = useMemo(() => {
    const out: Array<{
      item_id: string;
      storageKey: string;
      frameId: string;
      target_frame: string;
      label: string;
      context?: string;
      prompt: string;
      modelAnswer: string;
    }> = [];
    for (const block of items) {
      for (const tr of block.transfers || []) {
        const item_id = `${block.id}_${tr.label}`;
        out.push({
          item_id,
          storageKey: `${manifestItem.file}::${item_id}`,
          frameId: block.id,
          target_frame: block.target_frame,
          label: tr.label,
          context: tr.context,
          prompt: tr.prompt,
          modelAnswer: tr.answer || tr.sample_response || '',
        });
      }
    }
    return out;
  }, [items, manifestItem.file]);

  const draftStorageKey = `drafts:${jobId}`;
  const [transcripts, setTranscripts] = useState<Record<string, string>>(() => {
    let savedDrafts: Record<string, string> = {};
    try {
      const raw = localStorage.getItem(draftStorageKey);
      if (raw) savedDrafts = JSON.parse(raw) || {};
    } catch {
      // ignore
    }
    const init: Record<string, string> = {};
    for (const row of flatRows) {
      init[row.item_id] = savedDrafts[row.item_id] ?? snapshot.attempts[row.storageKey]?.answer ?? '';
    }
    return init;
  });

  useEffect(() => {
    try {
      const hasAny = Object.values(transcripts).some((v) => v && v.trim().length > 0);
      if (hasAny) localStorage.setItem(draftStorageKey, JSON.stringify(transcripts));
      else localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  }, [transcripts, draftStorageKey]);
  const [interims, setInterims] = useState<Record<string, string>>({});
  const [audioBlobs, setAudioBlobs] = useState<Record<string, { blob: Blob; url: string; dur: number }>>({});
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      Object.values(audioBlobs).forEach((a) => URL.revokeObjectURL(a.url));
    };
  }, []);

  const reviewSet = useMemo(
    () => new Set(snapshot.speakingReviewQueue.map((q) => q.queue_id)),
    [snapshot.speakingReviewQueue]
  );

  const handleCheckAll = async () => {
    stopAllDictation();
    stopAllVoiceRecorders();
    setChecking(true);
    setError(null);
    const snapshotTx = { ...transcripts };
    try {
      await runGradingJob(jobId, 'speaking', 'Grading transfers...', async () => {
        const results = await gradeContextTransferBatch(
          flatRows.map((row) => ({
            item_id: row.item_id,
            target_frame: row.target_frame,
            question: row.prompt,
            user_transcript: snapshotTx[row.item_id] || '',
          }))
        );

        const feedbackMap: Record<string, SpeakingAiFeedback> = {};
        let naturalCount = 0;

        for (const res of results) {
          const row = flatRows.find((r) => r.item_id === res.item_id);
          if (!row) continue;
          feedbackMap[row.storageKey] = res;
          if (res.status === 'natural') naturalCount++;

          if (res.status !== 'missing') {
            await logAttempt({
              itemId: row.storageKey,
              kind: 'sp_context_transfer',
              topicId: manifestItem.id,
              correct: res.status === 'natural',
              assisted: res.status === 'works_missing_target',
              answer: snapshotTx[row.item_id] || '',
              rating:
                res.status === 'natural'
                  ? 'correct'
                  : res.status === 'works_missing_target'
                  ? 'close'
                  : 'revisit',
            });
          }

          // Auto-push needs_polish and works_missing_target to Review queue
          if (res.status === 'needs_polish' || res.status === 'works_missing_target') {
            const qItem: SpeakingReviewQueueItem = {
              queue_id: row.storageKey,
              file: manifestItem.file,
              sourceId: manifestItem.id,
              kind: manifestItem.kind,
              topic_title: manifestItem.title,
              template: 'context_transfer',
              item_id: row.item_id,
              question: row.prompt,
              target: [row.target_frame],
              cue_points: [],
              model_answer: row.modelAnswer,
              last_status: res.status,
              saved_feedback: res,
              pushed_at: new Date().toISOString(),
            };
            await pushSpeakingReview(qItem);
          }
        }

        await saveSpeakingFeedbackBatch(feedbackMap);
        if (naturalCount > 0) playCorrect();
        showToast('Feedback ready & saved');
      });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setChecking(false);
    }
  };

  const handleResetAll = async () => {
    stopAllDictation();
    stopAllVoiceRecorders();
    await clearSpeakingFeedbackKeys(flatRows.map((r) => r.storageKey));
    Object.values(audioBlobs).forEach((a) => URL.revokeObjectURL(a.url));
    setAudioBlobs({});
    setTranscripts({});
    try {
      localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  };

  return (
    <div className="stack-md">
      {items.map((block, bIdx) => (
        <div key={block.id} className="card stack-md">
          <div className="row-between">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="eyebrow">Frame {bIdx + 1}</span>
              <span className="frame-pill-pink">{block.target_frame}</span>
            </div>
            <SpeakButton text={block.target_frame} title="Listen to target frame" />
          </div>

          <div className="stack-md">
            {(block.transfers || []).map((tr) => {
              const item_id = `${block.id}_${tr.label}`;
              const storageKey = `${manifestItem.file}::${item_id}`;
              const fb = snapshot.speakingFeedback[storageKey];
              const inRev = reviewSet.has(storageKey);
              const modelAns = tr.answer || tr.sample_response || '';

              return (
                <div
                  key={item_id}
                  className="card-flat stack-sm"
                  style={{ padding: '14px 16px', background: 'rgba(255, 255, 255, 0.72)' }}
                >
                  <div className="row-between" style={{ gap: 8 }}>
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <span className="pill pill-rose">{tr.label}</span>
                      {tr.context && <span className="muted" style={{ fontSize: 12.5 }}>{tr.context}</span>}
                    </div>
                    <SpeakButton text={tr.prompt} title="Listen to prompt" />
                  </div>

                  <p style={{ fontWeight: 600, fontSize: 14.5 }}>{tr.prompt}</p>

                  <textarea
                    rows={2}
                    value={transcripts[item_id] ?? ''}
                    onChange={(e) =>
                      setTranscripts((prev) => ({ ...prev, [item_id]: e.target.value }))
                    }
                    placeholder="Record aloud with the mic (or type) using the target frame..."
                    style={{ width: '100%', resize: 'vertical' }}
                  />

                  {interims[item_id] && (
                    <div className="muted" style={{ fontSize: 12, fontStyle: 'italic' }}>
                      Hearing: {interims[item_id]}...
                    </div>
                  )}

                  {audioBlobs[item_id] && (
                    <audio
                      controls
                      src={audioBlobs[item_id].url}
                      style={{ width: '100%', height: 36 }}
                    />
                  )}

                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <VoiceRecordTranscribeButton
                      compact
                      label={audioBlobs[item_id] ? 'Record again' : 'Record & transcribe'}
                      onInterimChange={(txt) =>
                        setInterims((prev) => ({ ...prev, [item_id]: txt }))
                      }
                      onTranscriptCommit={(chunk) =>
                        setTranscripts((prev) => ({
                          ...prev,
                          [item_id]: prev[item_id]?.trim()
                            ? `${prev[item_id].trim()} ${chunk}`
                            : chunk,
                        }))
                      }
                      onAudioReady={(blob, dur) => {
                        setAudioBlobs((prev) => {
                          if (prev[item_id]) URL.revokeObjectURL(prev[item_id].url);
                          return {
                            ...prev,
                            [item_id]: { blob, url: URL.createObjectURL(blob), dur },
                          };
                        });
                      }}
                      onError={setError}
                    />
                    {((transcripts[item_id] ?? '').trim() || audioBlobs[item_id]) && (
                      <button
                        type="button"
                        className="ghost"
                        onClick={async () => {
                          const txt = (transcripts[item_id] ?? '').trim();
                          const rec = audioBlobs[item_id];
                          await upsertPortfolio({
                            id: `sp-transfer:${storageKey}`,
                            kind: 'speaking_transfer',
                            promptId: storageKey,
                            promptText: `${tr.prompt} (${block.target_frame})`,
                            topicId: stripParentheticalSubject(manifestItem.title),
                            text: txt,
                            wordCount: txt.split(/\s+/).filter(Boolean).length,
                            audioBlob: rec?.blob,
                            audioMime: rec?.blob.type,
                            durationSec: rec?.dur,
                            selfNotes: modelAns ? `Model: ${modelAns}` : undefined,
                          });
                          playCorrect();
                          showToast('Saved to Portfolio (Speaking Transfer)');
                        }}
                      >
                        <FolderPlus size={14} />
                        Save to Portfolio
                      </button>
                    )}
                  </div>

                  {fb && (
                    <SpeakingFeedbackBox
                      feedback={fb}
                      modelAnswer={modelAns}
                      inReview={inRev}
                      noteContext={{
                        noteId: `sp-fb:${storageKey}`,
                        topicId: manifestItem.id,
                        title: `${stripParentheticalSubject(manifestItem.title)} — ${block.target_frame}`,
                        question: tr.prompt,
                      }}
                      onToggleReview={() => {
                        if (inRev) {
                          removeSpeakingReview(storageKey);
                        } else {
                          pushSpeakingReview({
                            queue_id: storageKey,
                            file: manifestItem.file,
                            sourceId: manifestItem.id,
                            kind: manifestItem.kind,
                            topic_title: manifestItem.title,
                            template: 'context_transfer',
                            item_id,
                            question: tr.prompt,
                            target: [block.target_frame],
                            cue_points: [],
                            model_answer: modelAns,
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
          </div>
        </div>
      ))}

      {error && (
        <div className="card-flat" style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13.5 }}>
          {error}
        </div>
      )}

      {activeJob && (
        <BearProgressBar
          kind="speaking"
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

/* =========================================================
   BATCHED SPEAKING PROMPTS SECTION (Part 1 batch OR Part 2 2-min turn)
   ========================================================= */
function SpeakingPromptBatchSection({
  manifestItem,
  items,
}: {
  manifestItem: SpeakingManifestItem;
  items: SpeakingPromptItem[];
}) {
  const {
    snapshot,
    logAttempt,
    saveSpeakingFeedbackBatch,
    clearSpeakingFeedbackKeys,
    pushSpeakingReview,
    removeSpeakingReview,
    upsertPortfolio,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();

  const jobId = `sp-pr:${manifestItem.id}`;
  const activeJob = activeGradingJobs.find((j) => j.id === jobId);

  const draftStorageKey = `drafts:${jobId}`;
  const [transcripts, setTranscripts] = useState<Record<string, string>>(() => {
    let savedDrafts: Record<string, string> = {};
    try {
      const raw = localStorage.getItem(draftStorageKey);
      if (raw) savedDrafts = JSON.parse(raw) || {};
    } catch {
      // ignore
    }
    const init: Record<string, string> = {};
    for (const it of items) {
      init[it.id] = savedDrafts[it.id] ?? snapshot.attempts[`${manifestItem.file}::${it.id}`]?.answer ?? '';
    }
    return init;
  });

  useEffect(() => {
    try {
      const hasAny = Object.values(transcripts).some((v) => v && v.trim().length > 0);
      if (hasAny) localStorage.setItem(draftStorageKey, JSON.stringify(transcripts));
      else localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  }, [transcripts, draftStorageKey]);
  const [interims, setInterims] = useState<Record<string, string>>({});
  const [audioBlobs, setAudioBlobs] = useState<Record<string, { blob: Blob; url: string; dur: number }>>({});
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      Object.values(audioBlobs).forEach((a) => URL.revokeObjectURL(a.url));
    };
  }, []);

  useEffect(() => {
    if (countdown === null || countdown <= 0) return;
    const t = window.setInterval(() => setCountdown((c) => (c !== null && c > 0 ? c - 1 : 0)), 1000);
    return () => window.clearInterval(t);
  }, [countdown]);

  const reviewSet = useMemo(
    () => new Set(snapshot.speakingReviewQueue.map((q) => q.queue_id)),
    [snapshot.speakingReviewQueue]
  );

  const handleCheckAll = async () => {
    stopAllDictation();
    stopAllVoiceRecorders();
    setChecking(true);
    setError(null);
    const snapshotTx = { ...transcripts };
    try {
      await runGradingJob(jobId, 'speaking', 'Grading speaking...', async () => {
        const partLabel = manifestItem.kind === 'sp2' ? 'Speaking Part 2' : 'Speaking Part 1';
        const results = await gradeSpeakingPromptBatch(
          partLabel,
          items.map((it) => ({
            item_id: it.id,
            question: it.question,
            cue_points: it.cue_points || [],
            target_phrases: it.target_phrases || [],
            model_answer: it.model_answer || '',
            user_transcript: snapshotTx[it.id] || '',
          }))
        );

        const feedbackMap: Record<string, SpeakingAiFeedback> = {};
        let anyNatural = false;

        for (const res of results) {
          const it = items.find((x) => x.id === res.item_id);
          if (!it) continue;
          const storageKey = `${manifestItem.file}::${it.id}`;
          feedbackMap[storageKey] = res;
          if (res.status === 'natural') anyNatural = true;

          if (res.status !== 'missing') {
            await logAttempt({
              itemId: storageKey,
              kind: 'sp_prompt',
              topicId: manifestItem.id,
              correct: res.status === 'natural',
              assisted: res.status === 'works_missing_target',
              answer: snapshotTx[it.id] || '',
              rating:
                res.status === 'natural'
                  ? 'correct'
                  : res.status === 'works_missing_target'
                  ? 'close'
                  : 'revisit',
            });

            // SP1 Questions & SP2 2-Minute Speaking are ALWAYS subject to Spaced Repetition:
            // whatever Gemini returns, save the feedback and move to the next SR day!
            await pushSpeakingReview(
              {
                queue_id: storageKey,
                file: manifestItem.file,
                sourceId: manifestItem.id,
                kind: manifestItem.kind,
                topic_title: manifestItem.title,
                template: 'speaking_prompt',
                item_id: it.id,
                question: it.question,
                target: it.target_phrases || [],
                cue_points: it.cue_points || [],
                model_answer: it.model_answer || '',
                last_status: res.status,
                saved_feedback: res,
                pushed_at: new Date().toISOString(),
              },
              { advanceToNextSrDay: true }
            );
          }
        }

        await saveSpeakingFeedbackBatch(feedbackMap);
        if (anyNatural) playCelebration();
        showToast('Speaking feedback ready & saved');
      });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setChecking(false);
    }
  };

  const handleResetAll = async () => {
    stopAllDictation();
    stopAllVoiceRecorders();
    await clearSpeakingFeedbackKeys(items.map((it) => `${manifestItem.file}::${it.id}`));
    Object.values(audioBlobs).forEach((a) => URL.revokeObjectURL(a.url));
    setAudioBlobs({});
    setTranscripts({});
    try {
      localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  };

  return (
    <div className="stack-md">
      {manifestItem.kind === 'sp2' && (
        <div className="card-flat row-between" style={{ padding: '10px 14px' }}>
          <div className="row" style={{ gap: 8 }}>
            <Clock size={15} />
            <strong style={{ fontSize: 14 }}>
              {countdown === null
                ? '2-Minute Long Turn Timer'
                : `${String(Math.floor(countdown / 60)).padStart(2, '0')}:${String(
                    countdown % 60
                  ).padStart(2, '0')}`}
            </strong>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" onClick={() => setCountdown(120)}>
              Start 2:00
            </button>
            {countdown !== null && (
              <button type="button" className="ghost" onClick={() => setCountdown(null)}>
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {items.map((it, idx) => {
        const storageKey = `${manifestItem.file}::${it.id}`;
        const fb = snapshot.speakingFeedback[storageKey];
        const inRev = reviewSet.has(storageKey);

        return (
          <div key={it.id} className="exercise-box">
            <div className="row-between">
              <span className="eyebrow">
                {manifestItem.kind === 'sp2' ? 'Cue Card Prompt' : `Question ${idx + 1}`}
              </span>
              <SpeakButton text={it.question} title="Listen to question" />
            </div>

            <p style={{ fontSize: 16.5, fontWeight: 700, lineHeight: 1.45 }}>{it.question}</p>

            {it.cue_points && it.cue_points.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14.5, lineHeight: 1.6 }}>
                {it.cue_points.map((cp, i) => (
                  <li key={i}>{cp}</li>
                ))}
              </ul>
            )}

            {it.part_outline && it.part_outline.length > 0 && (
              <details className="card-flat" style={{ padding: '10px 14px' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13.5 }}>
                  Part-by-part speaking outline
                </summary>
                <div className="stack-xs" style={{ marginTop: 10 }}>
                  {it.part_outline.map((p) => (
                    <div key={p.part_number} style={{ fontSize: 13.5 }}>
                      <strong>
                        Part {p.part_number}: {p.title}
                      </strong>{' '}
                      — <span className="muted">{p.goal}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {it.target_phrases && it.target_phrases.length > 0 && (
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {it.target_phrases.map((tp, i) => (
                  <span key={i} className="pill pill-rose" style={{ fontSize: 12 }}>
                    {tp}
                  </span>
                ))}
              </div>
            )}

            <textarea
              rows={manifestItem.kind === 'sp2' ? 7 : 3}
              value={transcripts[it.id] ?? ''}
              onChange={(e) =>
                setTranscripts((prev) => ({ ...prev, [it.id]: e.target.value }))
              }
              placeholder="Live transcript appears here as you speak, or you can type your answer..."
              style={{ width: '100%', resize: 'vertical', lineHeight: 1.6 }}
            />

            {interims[it.id] && (
              <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
                Hearing: {interims[it.id]}...
              </div>
            )}

            {audioBlobs[it.id] && (
              <audio
                controls
                src={audioBlobs[it.id].url}
                style={{ width: '100%', height: 38 }}
              />
            )}

            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <VoiceRecordTranscribeButton
                label={audioBlobs[it.id] ? 'Record again' : 'Record & transcribe'}
                onInterimChange={(txt) => setInterims((prev) => ({ ...prev, [it.id]: txt }))}
                onTranscriptCommit={(chunk) =>
                  setTranscripts((prev) => ({
                    ...prev,
                    [it.id]: prev[it.id]?.trim() ? `${prev[it.id].trim()} ${chunk}` : chunk,
                  }))
                }
                onAudioReady={(blob, dur) => {
                  setAudioBlobs((prev) => {
                    if (prev[it.id]) URL.revokeObjectURL(prev[it.id].url);
                    return {
                      ...prev,
                      [it.id]: { blob, url: URL.createObjectURL(blob), dur },
                    };
                  });
                }}
                onError={setError}
              />
              {((transcripts[it.id] ?? '').trim() || audioBlobs[it.id]) && (
                <button
                  type="button"
                  className="ghost"
                  onClick={async () => {
                    const txt = (transcripts[it.id] ?? '').trim();
                    const rec = audioBlobs[it.id];
                    await upsertPortfolio({
                      id: `sp-prompt:${storageKey}`,
                      kind: 'speaking',
                      promptId: storageKey,
                      promptText: it.question,
                      topicId: stripParentheticalSubject(manifestItem.title),
                      text: txt,
                      wordCount: txt.split(/\s+/).filter(Boolean).length,
                      audioBlob: rec?.blob,
                      audioMime: rec?.blob.type,
                      durationSec: rec?.dur,
                      selfNotes: fb?.verdict ? `Feedback: ${fb.verdict}` : undefined,
                    });
                    playCorrect();
                    showToast('Saved to Portfolio (Prompt)');
                  }}
                >
                  <FolderPlus size={14} />
                  Save to Portfolio
                </button>
              )}
            </div>

            {fb && (
              <SpeakingFeedbackBox
                feedback={fb}
                modelAnswer={it.model_answer}
                inReview={inRev}
                noteContext={{
                  noteId: `sp-fb:${storageKey}`,
                  topicId: manifestItem.id,
                  title: `${stripParentheticalSubject(manifestItem.title)} — Question feedback`,
                  question: it.question,
                }}
                onToggleReview={() => {
                  if (inRev) {
                    removeSpeakingReview(storageKey);
                  } else {
                    pushSpeakingReview({
                      queue_id: storageKey,
                      file: manifestItem.file,
                      sourceId: manifestItem.id,
                      kind: manifestItem.kind,
                      topic_title: manifestItem.title,
                      template: 'speaking_prompt',
                      item_id: it.id,
                      question: it.question,
                      target: it.target_phrases || [],
                      cue_points: it.cue_points || [],
                      model_answer: it.model_answer || '',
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
        <div className="card-flat" style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13.5 }}>
          {error}
        </div>
      )}

      {activeJob && (
        <BearProgressBar
          kind="speaking"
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

/* =========================================================
   SPEAKING LANGUAGE STUDY SECTION (Phrases + Core Sentences)
   ========================================================= */
interface SpeakingLangPhrase {
  id: string;
  phrase: string;
  meaning: string;
  type?: string;
  partLabel?: string;
}

interface SpeakingLangSentence {
  id: string;
  sentence: string;
  sourceLabel: string;
  partLabel?: string;
}

function SpeakingLanguageSection({
  manifestItem,
  phrases,
  sentences,
}: {
  manifestItem: SpeakingManifestItem;
  phrases: SpeakingLangPhrase[];
  sentences: SpeakingLangSentence[];
}) {
  const {
    snapshot,
    toggleSaved,
    isSaved,
    upsertNote,
    markMastery,
    completeUnitStep,
    showToast,
  } = useLearner();
  const [subTab, setSubTab] = useState<'phrases' | 'sentences'>('phrases');
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const cleanTitle = stripParentheticalSubject(manifestItem.title);

  const studiedPhraseCount = phrases.filter(
    (p) => (snapshot.mastery[`sp-phrase:${manifestItem.id}:${p.id}`]?.stage ?? 0) >= 1
  ).length;
  const languageUnderstood =
    Boolean(snapshot.unitSteps[`${manifestItem.id}:language`]?.completed) ||
    (phrases.length > 0 && studiedPhraseCount >= phrases.length);

  const handleMarkPhraseUnderstood = async (p: SpeakingLangPhrase) => {
    await markMastery({
      contextId: `sp-phrase:${manifestItem.id}:${p.id}`,
      topicId: manifestItem.id,
      unitId: manifestItem.id,
      target: p.phrase,
      meaning: p.meaning,
      minStage: 1,
    });
    playCorrect();
  };

  const handleMarkAllUnderstood = async () => {
    for (const p of phrases) {
      const ctxId = `sp-phrase:${manifestItem.id}:${p.id}`;
      if ((snapshot.mastery[ctxId]?.stage ?? 0) < 1) {
        await markMastery({
          contextId: ctxId,
          topicId: manifestItem.id,
          unitId: manifestItem.id,
          target: p.phrase,
          meaning: p.meaning,
          minStage: 1,
        });
      }
    }
    await completeUnitStep(manifestItem.id, manifestItem.id, 'language', true);
    playCelebration();
    showToast('Marked Language as understood');
  };

  const openNoteFor = (noteId: string) => {
    if (openNoteId === noteId) {
      setOpenNoteId(null);
      return;
    }
    const existing = snapshot.notes.find((n) => n.id === noteId);
    setNoteDraft(existing?.content ?? '');
    setOpenNoteId(noteId);
  };

  const saveItemNote = async (noteId: string, title: string) => {
    if (!noteDraft.trim()) return;
    await upsertNote({
      id: noteId,
      scope: 'speaking',
      refId: noteId,
      topicId: manifestItem.id,
      title,
      content: noteDraft.trim(),
    });
    playCorrect();
    showToast('Saved to Notebook');
    setOpenNoteId(null);
  };

  return (
    <div className="stack-md">
      <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
        <div className="segmented">
          <button
            type="button"
            className={subTab === 'phrases' ? 'active' : ''}
            onClick={() => setSubTab('phrases')}
          >
            Phrases
          </button>
          <button
            type="button"
            className={subTab === 'sentences' ? 'active' : ''}
            onClick={() => setSubTab('sentences')}
          >
            Core Sentences
          </button>
        </div>
      </div>

      {subTab === 'phrases' ? (
        phrases.length === 0 ? (
          <div className="card">
            <p className="muted">No phrases listed in this lesson.</p>
          </div>
        ) : (
          <div className="stack-sm">
            {phrases.map((p) => {
              const bmId = `sp-phrase:${manifestItem.id}:${p.id}`;
              const saved = isSaved('vocabulary', bmId);
              const masteryRec = snapshot.mastery[bmId];
              const isStudied = (masteryRec?.stage ?? 0) >= 1;
              const noteId = `sp-lang:${manifestItem.id}:${p.id}`;
              const existingNote = snapshot.notes.find((n) => n.id === noteId);

              return (
                <article key={p.id} className="card stack-sm" style={{ padding: '16px 20px' }}>
                  <div className="row-between" style={{ alignItems: 'flex-start', gap: 10 }}>
                    <div className="stack-xs" style={{ gap: 4 }}>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 17 }}>{p.phrase}</strong>
                        <SpeakButton text={p.phrase} title="Listen to phrase" />
                        {p.type && (
                          <span className="pill" style={{ fontSize: 11.5 }}>
                            {p.type.replace(/_/g, ' ')}
                          </span>
                        )}
                        {p.partLabel && (
                          <span className="muted" style={{ fontSize: 12 }}>
                            {p.partLabel}
                          </span>
                        )}
                      </div>
                      <p style={{ fontSize: 14.5, lineHeight: 1.55 }}>{p.meaning}</p>
                    </div>

                    <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        className={isStudied ? 'pill pill-green' : 'ghost'}
                        style={{ padding: '4px 9px', fontSize: 12 }}
                        onClick={() => handleMarkPhraseUnderstood(p)}
                        title="Mark phrase as understood"
                      >
                        <Check size={13} />
                        {isStudied ? 'Understood' : 'Mark understood'}
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: 6 }}
                        onClick={() => openNoteFor(noteId)}
                        title="Add personal note"
                      >
                        <NotebookPen size={14} />
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: 6 }}
                        onClick={() =>
                          toggleSaved({
                            type: 'vocabulary',
                            id: bmId,
                            title: p.phrase,
                            subtitle: `${p.meaning} — ${cleanTitle}`,
                            topicId: manifestItem.id,
                          })
                        }
                        title={saved ? 'Remove from Collection' : 'Save to Collection'}
                      >
                        <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </div>

                  {existingNote && openNoteId !== noteId && (
                    <div
                      className="card-flat"
                      style={{ padding: '8px 12px', fontSize: 13.5, whiteSpace: 'pre-wrap' }}
                    >
                      {existingNote.content}
                    </div>
                  )}

                  {openNoteId === noteId && (
                    <div className="stack-xs">
                      <NoteEditor
                        rows={2}
                        value={noteDraft}
                        onChange={setNoteDraft}
                        placeholder="Add your own speaking example or pronunciation cue..."
                        autoFocus
                      />
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                        <button type="button" className="ghost" onClick={() => setOpenNoteId(null)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={!noteDraft.trim()}
                          onClick={() => saveItemNote(noteId, p.phrase)}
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
        )
      ) : sentences.length === 0 ? (
        <div className="card">
          <p className="muted">No core sentences extracted for this lesson.</p>
        </div>
      ) : (
        <div className="stack-sm">
          {sentences.map((s, idx) => {
            const bmId = `sp-sent:${manifestItem.id}:${s.id}`;
            const saved = isSaved('vocabulary', bmId);
            const noteId = `sp-sentnote:${manifestItem.id}:${s.id}`;
            const existingNote = snapshot.notes.find((n) => n.id === noteId);

            return (
              <article key={s.id} className="card stack-sm" style={{ padding: '15px 18px' }}>
                <div className="row-between" style={{ alignItems: 'flex-start', gap: 10 }}>
                  <div className="stack-xs" style={{ gap: 4 }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="eyebrow">{idx + 1}</span>
                      {s.partLabel && (
                        <span className="pill" style={{ fontSize: 11 }}>
                          {s.partLabel}
                        </span>
                      )}
                    </div>
                    <p style={{ fontSize: 15, fontWeight: 500, lineHeight: 1.6 }}>{s.sentence}</p>
                  </div>

                  <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                    <SpeakButton text={s.sentence} title="Listen to sentence" />
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: 6 }}
                      onClick={() => openNoteFor(noteId)}
                      title="Add note"
                    >
                      <NotebookPen size={14} />
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: 6 }}
                      onClick={() =>
                        toggleSaved({
                          type: 'vocabulary',
                          id: bmId,
                          title: s.sentence,
                          subtitle: cleanTitle,
                          topicId: manifestItem.id,
                        })
                      }
                      title={saved ? 'Remove from Collection' : 'Save sentence to Collection'}
                    >
                      <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>

                {existingNote && openNoteId !== noteId && (
                  <div
                    className="card-flat"
                    style={{ padding: '8px 12px', fontSize: 13.5, whiteSpace: 'pre-wrap' }}
                  >
                    {existingNote.content}
                  </div>
                )}

                {openNoteId === noteId && (
                  <div className="stack-xs">
                    <NoteEditor
                      rows={2}
                      value={noteDraft}
                      onChange={setNoteDraft}
                      placeholder="Write a note on phrasing, rhythm, or stress..."
                      autoFocus
                    />
                    <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                      <button type="button" className="ghost" onClick={() => setOpenNoteId(null)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={!noteDraft.trim()}
                        onClick={() => saveItemNote(noteId, cleanTitle)}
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
      )}

      {/* Bottom Mark Understood bar (syncs Language progress & Mastery Count) */}
      <div className="card-flat row-between" style={{ padding: '12px 16px', flexWrap: 'wrap', gap: 10 }}>
        <span className="muted" style={{ fontSize: 13.5 }}>
          {languageUnderstood
            ? 'All phrases in this Language section are marked understood.'
            : 'Finished reading through these phrases and core sentences?'}
        </span>
        <button
          type="button"
          className={languageUnderstood ? 'pill pill-green' : 'primary'}
          style={languageUnderstood ? { padding: '7px 14px', fontSize: 13 } : undefined}
          onClick={handleMarkAllUnderstood}
        >
          <Check size={14} />
          {languageUnderstood ? 'Understood' : 'Mark understood'}
        </button>
      </div>
    </div>
  );
}

/* =========================================================
   MAIN SPEAKING WORKSPACE
   ========================================================= */
interface SpeakingWorkspaceProps {
  manifestList: SpeakingManifestItem[];
  initialItem: SpeakingManifestItem;
  onExit: () => void;
}

interface SidebarSection {
  id: string;
  label: string;
  heading: string;
  instructions?: string;
  block?: SpeakingExerciseBlock;
  partLabel?: string;
  isLanguage?: boolean;
  isNotes?: boolean;
}

function getGapFillPassNumber(ex: SpeakingExerciseBlock): number {
  const m = ex.title.match(/Pass\s*(\d+)/i);
  if (m) return Number(m[1]);
  if (ex.pass_type === 'grammar') return 1;
  if (ex.pass_type === 'collocation_and_grammar') return 2;
  return 3;
}

export function SpeakingWorkspace({
  manifestList,
  initialItem,
  onExit,
}: SpeakingWorkspaceProps) {
  const { snapshot, updateLastSpeakingLocation } = useLearner();
  const [itemIdx, setItemIdx] = useState(() => {
    const i = manifestList.findIndex((m) => m.id === initialItem.id);
    return i >= 0 ? i : 0;
  });
  const activeItem = manifestList[itemIdx] ?? initialItem;

  const [data, setData] = useState<Sp1TopicData | Sp2CardData | null>(null);
  const [activeSecId, setActiveSecId] = useState<string>('');
  const [activeMatchRound, setActiveMatchRound] = useState<number>(1);
  const [showNewVocab, setShowNewVocab] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollBySecRef = useRef<Record<string, number>>({});

  const scrollTop = () => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const switchSectionSticky = (targetSecId: string, resetToTop = false) => {
    stopAllDictation();
    const curKey = `${activeItem.id}:${activeSecId}`;
    scrollBySecRef.current[curKey] = scrollRef.current ? scrollRef.current.scrollTop : window.scrollY;
    setActiveSecId(targetSecId);
    setActiveMatchRound(1);
    if (resetToTop) {
      scrollTop();
      return;
    }
    const nextKey = `${activeItem.id}:${targetSecId}`;
    const saved = scrollBySecRef.current[nextKey] ?? 0;
    window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = saved;
      window.scrollTo({ top: saved, behavior: 'auto' });
    });
  };

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setShowNewVocab(false);
    loadSpeakingFile(activeItem.file).then((loaded) => {
      if (!cancelled) setData(loaded);
    });
    updateLastSpeakingLocation({
      kind: activeItem.kind,
      id: activeItem.id,
      file: activeItem.file,
      number: activeItem.number,
      title: activeItem.title,
      subject: activeItem.subject,
      updatedAt: Date.now(),
    });
    return () => {
      cancelled = true;
    };
  }, [activeItem.id, activeItem.file]);

  const displayNumber = itemIdx + 1;
  const cleanPromptTitle = stripParentheticalSubject(activeItem.title);

  // Extract deduplicated phrases (Matching) + core sentences (Gap-Fill 1-3 & SP2 Reconstruction) for the Language step
  const speakingLanguage = useMemo(() => {
    const phrases: SpeakingLangPhrase[] = [];
    const sentences: SpeakingLangSentence[] = [];
    const seenPhrases = new Set<string>();
    const seenSentences = new Set<string>();
    if (!data) return { phrases, sentences };

    const collectBlock = (ex: SpeakingExerciseBlock, partLabel?: string) => {
      if (ex.template === 'matching') {
        for (const it of (ex.items as SpeakingMatchItem[]) || []) {
          const key = (it.phrase || '').trim().toLowerCase();
          if (!key || seenPhrases.has(key)) continue;
          seenPhrases.add(key);
          phrases.push({
            id: it.id || key,
            phrase: it.phrase.trim(),
            meaning: it.meaning,
            type: it.type,
            partLabel,
          });
        }
      } else if (ex.template === 'gap_fill') {
        for (const it of (ex.items as SpeakingGapFillItem[]) || []) {
          const sent = (it.full_sentence || '').trim();
          const key = sent.toLowerCase();
          if (!key || seenSentences.has(key)) continue;
          seenSentences.add(key);
          sentences.push({
            id: it.sentence_id || it.id || String(sentences.length + 1),
            sentence: sent,
            sourceLabel: 'Gap-Fill',
            partLabel,
          });
        }
      } else if (ex.template === 'reconstruction' && activeItem.kind === 'sp2') {
        for (const it of (ex.items as SpeakingReconstructionItem[]) || []) {
          const sent = (it.answer || '').trim();
          const key = sent.toLowerCase();
          if (!key || seenSentences.has(key)) continue;
          seenSentences.add(key);
          sentences.push({
            id: it.sentence_id || it.id || String(sentences.length + 1),
            sentence: sent,
            sourceLabel: 'Reconstruction',
            partLabel,
          });
        }
      }
    };

    if (activeItem.kind === 'sp1') {
      for (const ex of (data as Sp1TopicData).exercises || []) {
        collectBlock(ex);
      }
    } else {
      const sp2 = data as Sp2CardData;
      for (const part of sp2.parts || []) {
        const pLabel = `Part ${part.part_number}: ${part.title}`;
        for (const ex of part.exercises || []) {
          collectBlock(ex, pLabel);
        }
      }
    }

    return { phrases, sentences };
  }, [data, activeItem.kind]);

  // Build ordered sidebar sections cleanly with cohesive short titles
  const sections: SidebarSection[] = useMemo(() => {
    if (!data) return [];
    const list: SidebarSection[] = [
      {
        id: 'speaking_language',
        label: 'Language',
        heading: 'Language',
        isLanguage: true,
      },
    ];

    if (activeItem.kind === 'sp1') {
      const sp1 = data as Sp1TopicData;
      // Order SP1 so Questions (speaking_prompt) comes BEFORE Context Transfer!
      const templateRank = (ex: SpeakingExerciseBlock): number => {
        if (ex.template === 'matching') return 1;
        if (ex.template === 'gap_fill') return 2 + getGapFillPassNumber(ex) * 0.1;
        if (ex.template === 'error_correction') return 3;
        if (ex.template === 'reconstruction') return 4;
        if (ex.template === 'speaking_prompt') return 5;
        if (ex.template === 'context_transfer') return 6;
        return 7;
      };
      const ordered = [...(sp1.exercises || [])].sort(
        (a, b) => templateRank(a) - templateRank(b) || a.order - b.order
      );
      for (const ex of ordered) {
        let label = ex.title;
        let heading = ex.title;
        if (ex.template === 'matching') {
          label = 'Matching';
          heading = 'Matching';
        } else if (ex.template === 'gap_fill') {
          const passNum = getGapFillPassNumber(ex);
          label = `Gap-Fill ${passNum}`;
          heading = `Gap-Fill ${passNum}`;
        } else if (ex.template === 'error_correction') {
          label = 'Error Correction';
          heading = 'Error Correction';
        } else if (ex.template === 'reconstruction') {
          label = 'Reconstruction';
          heading = 'Sentence Reconstruction';
        } else if (ex.template === 'speaking_prompt') {
          label = 'Questions';
          heading = 'Questions';
        } else if (ex.template === 'context_transfer') {
          label = 'Context Transfer';
          heading = 'Context Transfer';
        }
        list.push({
          id: `ex_${ex.order}`,
          label,
          heading,
          instructions: ex.instructions,
          block: ex,
        });
      }
    } else {
      const sp2 = data as Sp2CardData;
      for (const part of sp2.parts || []) {
        for (const ex of part.exercises || []) {
          let shortType = 'Reconstruction';
          if (ex.template === 'matching') {
            shortType = 'Matching';
          } else if (ex.template === 'gap_fill') {
            shortType = `Gap-Fill ${getGapFillPassNumber(ex)}`;
          }
          list.push({
            id: `${part.part_id}_ex_${ex.order}`,
            label: `P${part.part_number}: ${shortType}`,
            heading: `Part ${part.part_number} ${shortType}`,
            instructions: ex.instructions,
            partLabel: `Part ${part.part_number}: ${part.title}`,
            block: ex,
          });
        }
      }
      for (const ex of sp2.consolidation_exercises || []) {
        if (ex.template === 'error_correction') {
          list.push({
            id: `cons_${ex.order}`,
            label: 'Error Correction',
            heading: 'Error Correction',
            instructions: ex.instructions,
            partLabel: 'Consolidation',
            block: ex,
          });
        } else if (ex.template === 'context_transfer') {
          list.push({
            id: `cons_${ex.order}`,
            label: 'Context Transfer',
            heading: 'Cross-Topic IELTS Practice',
            instructions: ex.instructions,
            partLabel: 'Consolidation',
            block: ex,
          });
        } else {
          list.push({
            id: `cons_${ex.order}`,
            label: '2-Minute Speaking',
            heading: '2-Minute Speaking',
            instructions:
              'Deliver the full 2-minute talk aloud using the notes. Then, there is a model answer.',
            partLabel: 'Consolidation',
            block: ex,
          });
        }
      }
    }
    return list;
  }, [data, activeItem.kind]);

  useEffect(() => {
    if (sections.length > 0 && !sections.some((s) => s.id === activeSecId)) {
      setActiveSecId(sections[0].id);
      setActiveMatchRound(1);
    }
  }, [sections, activeSecId]);

  const computeSectionRatio = (sec: SidebarSection): number => {
    if (sec.isLanguage) {
      if (snapshot.unitSteps[`${activeItem.id}:language`]?.completed) return 1;
      const total = speakingLanguage.phrases.length;
      if (total === 0) return 0;
      const studied = speakingLanguage.phrases.filter(
        (p) => (snapshot.mastery[`sp-phrase:${activeItem.id}:${p.id}`]?.stage ?? 0) >= 1
      ).length;
      return studied / total;
    }
    const block = sec.block;
    if (!block) return 0;
    const prefix = `${activeItem.file}:${sec.id}`;

    if (block.template === 'matching') {
      const items = (block.items as SpeakingMatchItem[]) || [];
      if (!items.length) return 0;
      const done = items.filter((it) => snapshot.attempts[`${prefix}:match:${it.id}`]?.answer === it.id).length;
      return done / items.length;
    }
    if (block.template === 'gap_fill') {
      const items = (block.items as SpeakingGapFillItem[]) || [];
      if (!items.length) return 0;
      const done = items.filter((it) => Boolean(snapshot.attempts[`${prefix}:gf:${it.id}`])).length;
      return done / items.length;
    }
    if (block.template === 'error_correction') {
      const items = (block.items as SpeakingErrorCorrectionItem[]) || [];
      if (!items.length) return 0;
      const done = items.filter((it) => Boolean(snapshot.attempts[`${prefix}:ec:${it.id}`])).length;
      return done / items.length;
    }
    if (block.template === 'reconstruction') {
      const items = (block.items as SpeakingReconstructionItem[]) || [];
      if (!items.length) return 0;
      const done = items.filter((it) => Boolean(snapshot.attempts[`${prefix}:rc:${it.id}`])).length;
      return done / items.length;
    }
    if (block.template === 'context_transfer') {
      const items = (block.items as SpeakingContextTransferItem[]) || [];
      let total = 0;
      let done = 0;
      for (const b of items) {
        for (const tr of b.transfers || []) {
          total++;
          const key = `${activeItem.file}::${b.id}_${tr.label}`;
          if (snapshot.speakingFeedback[key] && snapshot.speakingFeedback[key].status !== 'missing') {
            done++;
          }
        }
      }
      return total > 0 ? done / total : 0;
    }
    if (block.template === 'speaking_prompt') {
      const items = (block.items as SpeakingPromptItem[]) || [];
      if (!items.length) return 0;
      const done = items.filter((it) => {
        const fb = snapshot.speakingFeedback[`${activeItem.file}::${it.id}`];
        return fb && fb.status !== 'missing';
      }).length;
      return done / items.length;
    }
    return 0;
  };

  const activeSecIdx = sections.findIndex((s) => s.id === activeSecId);
  const activeSec = sections[activeSecIdx] ?? sections[0] ?? null;
  const nextSec =
    activeSecIdx >= 0 && activeSecIdx < sections.length - 1 ? sections[activeSecIdx + 1] : null;

  // If on a multi-round Matching section, find the next matching round before advancing to the next section
  const activeMatchRounds = useMemo(() => {
    if (activeSec?.block?.template !== 'matching') return [];
    const items = (activeSec.block.items as SpeakingMatchItem[]) || [];
    return Array.from(new Set(items.map((i) => i.round ?? 1))).sort((a, b) => a - b);
  }, [activeSec]);

  const nextMatchRound = useMemo(() => {
    if (activeMatchRounds.length <= 1) return null;
    const idx = activeMatchRounds.indexOf(activeMatchRound);
    const curIdx = idx >= 0 ? idx : 0;
    return curIdx < activeMatchRounds.length - 1 ? activeMatchRounds[curIdx + 1] : null;
  }, [activeMatchRounds, activeMatchRound]);

  return (
    <div className="unit-shell speaking-theme">
      <header className="unit-topbar">
        <div className="row">
          <button
            type="button"
            onClick={() => {
              stopAllDictation();
              onExit();
            }}
          >
            <ArrowLeft size={15} />
            {activeItem.kind === 'sp1' ? 'Speaking Part 1' : 'Speaking Part 2'}
          </button>
          <span style={{ opacity: 0.5 }}>/</span>
          <strong style={{ fontSize: 15.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeItem.kind === 'sp1'
              ? `Topic ${String(displayNumber).padStart(2, '0')} — ${cleanPromptTitle}`
              : `Prompt ${String(displayNumber).padStart(2, '0')} — ${cleanPromptTitle}`}
          </strong>
        </div>
        <TopBarQuickTools
          defaultSkill="speaking"
          topicId={activeItem.id}
          contextLabel={cleanPromptTitle}
          noteScope="speaking"
        />
      </header>

      <div className="unit-grid">
        {/* Sticky Left Speaking Sidebar */}
        <aside className="unit-sidebar">
          <div className="unit-sidebar-scroll">
            <div className="unit-number-bar">
              <button
                type="button"
                disabled={itemIdx === 0}
                onClick={() => {
                  stopAllDictation();
                  setItemIdx((i) => Math.max(0, i - 1));
                  scrollTop();
                }}
                aria-label="Previous"
              >
                <ChevronLeft size={16} />
              </button>
              <span>
                {activeItem.kind === 'sp1' ? 'Topic' : 'Prompt'}{' '}
                {String(displayNumber).padStart(2, '0')} / {manifestList.length}
              </span>
              <button
                type="button"
                disabled={itemIdx >= manifestList.length - 1}
                onClick={() => {
                  stopAllDictation();
                  setItemIdx((i) => Math.min(manifestList.length - 1, i + 1));
                  scrollTop();
                }}
                aria-label="Next"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <div className="unit-name-box">
              <div className="unit-title">{cleanPromptTitle}</div>
              {activeItem.subject && (
                <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                  {activeItem.subject}
                </div>
              )}
            </div>

            <div className="stack-sm" style={{ gap: 3 }}>
              {sections.map((sec) => {
                const Icon = sec.isLanguage
                  ? BookA
                  : sec.isNotes
                  ? NotebookPen
                  : sec.block?.template === 'matching'
                  ? Layers
                  : sec.block?.template === 'speaking_prompt'
                  ? Mic
                  : sec.block?.template === 'context_transfer'
                  ? Sparkles
                  : sec.block?.template === 'gap_fill'
                  ? BookOpen
                  : PenLine;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    className={`unit-step-btn ${!showNewVocab && activeSec?.id === sec.id ? 'active' : ''}`}
                    onClick={() => {
                      setShowNewVocab(false);
                      switchSectionSticky(sec.id, false);
                    }}
                  >
                    <Icon size={14} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {sec.label}
                    </span>
                    <PinkBattery ratio={computeSectionRatio(sec)} title={sec.label} />
                  </button>
                );
              })}
            </div>

            {/* SPEAKING RESOURCES */}
            <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 10, marginTop: 6 }}>
              <div className="eyebrow" style={{ padding: '0 10px 6px' }}>
                Resources
              </div>
              <div className="stack-sm" style={{ gap: 4 }}>
                <button
                  type="button"
                  className={`unit-step-btn ${showNewVocab ? 'active' : ''}`}
                  onClick={() => {
                    setShowNewVocab(true);
                    scrollTop();
                  }}
                >
                  <BookPlus size={15} />
                  <span>New vocabulary</span>
                </button>
              </div>
            </div>
          </div>

          <SidebarFooter />
        </aside>

        {/* Scrollable Right Content Pane */}
        <div className="unit-scroll-area" ref={scrollRef}>
          <main className="unit-main">
            {showNewVocab ? (
              <CustomVocabList
                surface="speaking"
                topicId={activeItem.id}
                contextLabel={cleanPromptTitle}
                embedded
              />
            ) : !data || !activeSec ? (
              <p className="muted">Loading speaking exercises...</p>
            ) : activeSec.isLanguage ? (
              <div className="stack-lg">
                <div>
                  <div className="eyebrow">{cleanPromptTitle}</div>
                  <h1 style={{ marginTop: 4 }}>Language</h1>
                </div>
                <SpeakingLanguageSection
                  manifestItem={activeItem}
                  phrases={speakingLanguage.phrases}
                  sentences={speakingLanguage.sentences}
                />
                {nextSec && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 6 }}>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => switchSectionSticky(nextSec.id, true)}
                    >
                      Up next: {nextSec.label}
                      <ArrowRight size={15} />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="stack-lg">
                <div>
                  <div className="eyebrow">{activeSec.partLabel || cleanPromptTitle}</div>
                  <h1 style={{ marginTop: 4 }}>{activeSec.heading}</h1>
                  {activeSec.instructions && (
                    <p className="muted" style={{ marginTop: 6, fontSize: 14 }}>
                      {activeSec.instructions}
                    </p>
                  )}
                </div>

                {activeSec.block?.template === 'matching' && (
                  <SpeakingMatchingBoard
                    key={`${activeItem.file}:${activeSec.id}`}
                    topicId={activeItem.id}
                    scopePrefix={`${activeItem.file}:${activeSec.id}`}
                    items={(activeSec.block.items as SpeakingMatchItem[]) || []}
                    activeRound={activeMatchRound}
                    onRoundChange={(r) => {
                      setActiveMatchRound(r);
                      scrollTop();
                    }}
                  />
                )}

                {activeSec.block?.template === 'gap_fill' && (
                  <div className="stack-md">
                    {((activeSec.block.items as SpeakingGapFillItem[]) || []).map((it, idx) => (
                      <LocalVoiceCard
                        key={`${activeItem.file}:${activeSec.id}:gf:${it.id}`}
                        itemId={`${activeItem.file}:${activeSec.id}:gf:${it.id}`}
                        kind="sp_gap_fill"
                        topicId={activeItem.id}
                        topicTitle={cleanPromptTitle}
                        eyebrow={String(idx + 1)}
                        prompt={it.prompt}
                        targetSentence={it.full_sentence}
                        helperNote={it.note}
                        allowSaveToCollection
                        checkFn={(val) => gradeGapFill(val, it.answers, it.full_sentence)}
                      />
                    ))}
                  </div>
                )}

                {activeSec.block?.template === 'error_correction' && (
                  <div className="stack-md">
                    {((activeSec.block.items as SpeakingErrorCorrectionItem[]) || []).map(
                      (it, idx) => (
                        <LocalVoiceCard
                          key={`${activeItem.file}:${activeSec.id}:ec:${it.id}`}
                          itemId={`${activeItem.file}:${activeSec.id}:ec:${it.id}`}
                          kind="sp_error_correction"
                          topicId={activeItem.id}
                          topicTitle={cleanPromptTitle}
                          eyebrow={String(idx + 1)}
                          prompt={it.flawed}
                          targetSentence={it.corrected}
                          helperNote={it.focus}
                          allowSaveToCollection
                          checkFn={(val) => gradeErrorCorrection(val, it.flawed, it.corrected)}
                        />
                      )
                    )}
                  </div>
                )}

                {activeSec.block?.template === 'reconstruction' && (
                  <div className="stack-md">
                    {((activeSec.block.items as SpeakingReconstructionItem[]) || []).map(
                      (it, idx) => (
                        <LocalVoiceCard
                          key={`${activeItem.file}:${activeSec.id}:rc:${it.id}`}
                          itemId={`${activeItem.file}:${activeSec.id}:rc:${it.id}`}
                          kind="sp_reconstruction"
                          topicId={activeItem.id}
                          topicTitle={cleanPromptTitle}
                          eyebrow={String(idx + 1)}
                          prompt="Rebuild the complete natural sentence from these cues:"
                          cues={it.cues}
                          targetSentence={it.answer}
                          allowSaveToCollection
                          allowSaveToPortfolio
                          checkFn={(val) => gradeReconstruction(val, it.answer)}
                        />
                      )
                    )}
                  </div>
                )}

                {activeSec.block?.template === 'context_transfer' && (
                  <ContextTransferBatchSection
                    key={`${activeItem.file}:${activeSec.id}`}
                    manifestItem={activeItem}
                    items={(activeSec.block.items as SpeakingContextTransferItem[]) || []}
                  />
                )}

                {activeSec.block?.template === 'speaking_prompt' && (
                  <SpeakingPromptBatchSection
                    key={`${activeItem.file}:${activeSec.id}`}
                    manifestItem={activeItem}
                    items={(activeSec.block.items as SpeakingPromptItem[]) || []}
                  />
                )}

                {(nextMatchRound !== null || nextSec) && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 6 }}>
                    {nextMatchRound !== null ? (
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          stopAllDictation();
                          setActiveMatchRound(nextMatchRound);
                          scrollTop();
                        }}
                      >
                        Up next: Round {nextMatchRound}
                        <ArrowRight size={15} />
                      </button>
                    ) : (
                      nextSec && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => switchSectionSticky(nextSec.id, true)}
                        >
                          Up next: {nextSec.label}
                          <ArrowRight size={15} />
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
