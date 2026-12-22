/**
 * ReviewPage.tsx
 *
 * Unified Daily Review hub pooling BOTH Writing & Speaking (+0, +1, +3, +7, +14, +30):
 *  - Smooth 1.2-second green confirmation hold before any passed/reviewed card fades out!
 *  - Wrong / "Still tricky" / "Revisit in Review" resets strictly back to +0d (due today) and stays visible.
 *  - Speaking Prompts (SP1 Questions & SP2 2-Minute Speaking): whatever Gemini returns on Re-grade,
 *    moves to the next spaced repetition day (+1 -> +3 -> +7 -> +14 -> +30 -> graduated).
 *  - Error Log entries appear as recall cards (Problem -> Reveal fix -> Got it / Still tricky).
 *  - Speaking local missed drills (Gap-Fill, Error Correction, Reconstruction) appear as fresh interactive cards.
 *  - Every Writing & Speaking exercise card starts completely BLANK & unrevealed (`freshReviewMode`).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CalendarArrowUp, Check, Eye, RefreshCw, RotateCcw, X } from 'lucide-react';
import {
  extractExpectedRecallAnswer,
  loadCompleteContextIndex,
  loadTopicOverlay,
  loadTransferPractice,
} from '../data/curriculumLoader';
import { loadSpeakingFile } from '../data/speakingLoader';
import { useLearner } from '../context/LearnerContext';
import {
  getDailyReviewSummary,
  getLocalDateKey,
  type AttemptRecord,
  type CustomVocabEntry,
  type ErrorLogEntry,
  type MasteryRecord,
} from '../data/learnerDb';
import type {
  ContextOccurrence,
  NormalizedTopicOverlay,
  TopicMeta,
  TransferPracticeItem,
} from '../types/curriculum';
import type {
  Sp1TopicData,
  Sp2CardData,
  SpeakingErrorCorrectionItem,
  SpeakingExerciseBlock,
  SpeakingGapFillItem,
  SpeakingReconstructionItem,
  SpeakingReviewQueueItem,
} from '../types/speaking';
import {
  gradeErrorCorrection,
  gradeGapFill,
  gradeReconstruction,
} from '../utils/speakingLocalGrader';
import type { WritingReviewQueueItem } from '../types/writingAi';
import { ShortTextExercise } from '../components/exercises/ShortTextExercise';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { SpeakingReviewCard } from '../components/SpeakingFeedbackBox';
import { WritingReviewCard } from '../components/WritingFeedbackBox';
import { SpeakButton } from '../components/SpeakButton';
import { DictateButton, stopAllDictation } from '../components/DictateButton';
import { SpacedRepetitionPanel, SpacedReviewCard } from './SpacedRepetitionPage';
import { playCorrect, playWrong } from '../utils/soundEngine';

const EXIT_HOLD_MS = 1200;

function lastHintForAttempt(att: AttemptRecord): string | undefined {
  if (att.rating === 'close') return 'Last time: Close';
  if (att.rating === 'revisit' || !att.correct) return 'Last time: Revisit';
  return undefined;
}

/* =========================================================
   ERROR LOG REVIEW CARD (Problem -> Reveal fix -> SR action)
   ========================================================= */
function ErrorLogReviewCard({
  entry,
  exiting,
  onGotIt,
  onResetToday,
  onSnooze,
}: {
  entry: ErrorLogEntry;
  exiting: boolean;
  onGotIt: () => void;
  onResetToday: () => void;
  onSnooze: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const surfaceCls = entry.skill === 'speaking' ? 'surface-speaking' : 'surface-writing';

  return (
    <div
      className={`card ${surfaceCls} stack-sm ${exiting ? 'review-card-exiting' : ''}`}
      style={{ padding: '16px 20px' }}
    >
      <div className="row-between" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="pill pill-accent">
            <AlertCircle size={12} />
            {entry.skill === 'speaking' ? 'Speaking' : 'Writing'}
          </span>
          <span className="pill">{entry.category}</span>
          {entry.contextLabel && (
            <span className="muted" style={{ fontSize: 12 }}>
              {entry.contextLabel}
            </span>
          )}
        </div>
        <button
          type="button"
          className="ghost"
          style={{ padding: '5px 10px', fontSize: 12.5 }}
          onClick={() => setRevealed((v) => !v)}
        >
          <Eye size={14} />
          {revealed ? 'Hide fix' : 'Reveal fix'}
        </button>
      </div>

      {entry.problem && (
        <div className="error-log-block error-log-problem">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Problem
          </div>
          <div style={{ fontSize: 14.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
            {entry.problem}
          </div>
        </div>
      )}

      {revealed && (
        <div className="stack-xs">
          {entry.fix && (
            <div className="error-log-block error-log-fix">
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Fix
              </div>
              <div style={{ fontSize: 14.5, fontWeight: 500, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                {entry.fix}
              </div>
            </div>
          )}
          {entry.takeaway && (
            <div className="error-log-block error-log-takeaway">
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Takeaway
              </div>
              <div style={{ fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                {entry.takeaway}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="ghost"
          style={{ padding: '6px 10px', fontSize: 12.5 }}
          onClick={onSnooze}
        >
          <CalendarArrowUp size={14} />
          Tomorrow
        </button>
        <button
          type="button"
          className="ghost"
          style={{ padding: '6px 10px', fontSize: 12.5 }}
          onClick={() => {
            playWrong();
            onResetToday();
          }}
        >
          <RotateCcw size={14} />
          Still tricky
        </button>
        <button
          type="button"
          className="primary"
          style={{ padding: '6px 12px', fontSize: 12.5 }}
          onClick={() => {
            playCorrect();
            onGotIt();
          }}
        >
          <Check size={14} />
          Got it
        </button>
      </div>
    </div>
  );
}

/* =========================================================
   SPEAKING LOCAL DRILL FRESH REVIEW CARD
   ========================================================= */
interface ResolvedSpeakingLocalItem {
  itemId: string;
  kind: 'sp_gap_fill' | 'sp_error_correction' | 'sp_reconstruction';
  topicId: string;
  topicTitle: string;
  prompt: string;
  cues?: string[];
  targetSentence: string;
  helperNote?: string;
  checkFn: (val: string) => { passed: boolean; score: number };
}

function SpeakingLocalReviewCard({
  item,
  lastHint,
  exiting,
  onPassed,
  onMissed,
}: {
  item: ResolvedSpeakingLocalItem;
  lastHint?: string;
  exiting: boolean;
  onPassed: (answer: string) => void;
  onMissed: (answer: string) => void;
}) {
  const [value, setValue] = useState('');
  const [interim, setInterim] = useState('');
  const [checked, setChecked] = useState(false);
  const [passed, setPassed] = useState(false);

  const label =
    item.kind === 'sp_gap_fill'
      ? 'Speaking Gap-Fill'
      : item.kind === 'sp_error_correction'
      ? 'Speaking Error Correction'
      : 'Speaking Reconstruction';

  const handleCheck = () => {
    stopAllDictation();
    const res = item.checkFn(value);
    setChecked(true);
    setPassed(res.passed);
    if (res.passed) {
      playCorrect();
      onPassed(value);
    } else {
      playWrong();
      onMissed(value);
    }
  };

  return (
    <div
      className={`exercise-box surface-speaking ${
        checked ? (passed ? 'correct' : 'wrong') : ''
      } ${exiting ? 'review-card-exiting' : ''}`}
    >
      <div className="row-between" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow">
            {label} — {item.topicTitle}
          </span>
          {lastHint && (
            <span className="pill" style={{ fontSize: 11 }}>
              {lastHint}
            </span>
          )}
        </div>
        {checked && (
          <span className={`pill ${passed ? 'pill-green' : 'pill-rose'}`}>
            {passed ? 'Natural match' : 'Reset to today'}
          </span>
        )}
      </div>

      {item.prompt && (
        <p style={{ fontSize: 15.5, fontWeight: 600, lineHeight: 1.55 }}>{item.prompt}</p>
      )}

      {item.cues && item.cues.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {item.cues.map((c, i) => (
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
        placeholder="Speak fresh using the mic (or type the sentence)..."
        style={{ width: '100%', resize: 'vertical' }}
      />

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Hearing: {interim}...
        </div>
      )}

      <div className="row-between" style={{ gap: 8 }}>
        <DictateButton
          compact
          label="Speak"
          onInterimChange={setInterim}
          onTranscriptCommit={(chunk) =>
            setValue((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
          }
        />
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
          style={{ padding: '12px 14px', background: passed ? 'var(--green)' : 'var(--ivory)' }}
        >
          <div className="row-between" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 6 }}>
              {passed ? <Check size={15} color="#2A5C30" /> : <X size={15} color="#9E475B" />}
              <span className="eyebrow" style={{ fontSize: 10 }}>
                Target sentence
              </span>
            </div>
            <SpeakButton text={item.targetSentence} label="Listen" title="Listen to target" />
          </div>
          <p style={{ fontWeight: 700, fontSize: 14.5, lineHeight: 1.55 }}>{item.targetSentence}</p>
          {item.helperNote && (
            <div className="muted" style={{ fontSize: 13 }}>
              {item.helperNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* =========================================================
   FLASHCARD REVIEW FOR SPEAKING PHRASES & CONSTRUCTS (never returns null!)
   ========================================================= */
function MasteryFlashcardReview({
  record,
  exiting,
  onGotIt,
  onResetToday,
}: {
  record: MasteryRecord;
  exiting: boolean;
  onGotIt: () => void;
  onResetToday: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const isSpeaking = record.contextId.startsWith('sp-phrase:');

  return (
    <div
      className={`card ${isSpeaking ? 'surface-speaking' : 'surface-writing'} stack-sm ${
        exiting ? 'review-card-exiting' : ''
      }`}
      style={{ padding: '16px 20px' }}
    >
      <div className="row-between" style={{ gap: 8 }}>
        <span className={`pill ${isSpeaking ? 'pill-rose' : 'pill-green'}`}>
          {isSpeaking ? 'Speaking phrase' : 'Expression / Construct'}
        </span>
        <button
          type="button"
          className="ghost"
          style={{ padding: '5px 10px', fontSize: 12.5 }}
          onClick={() => setRevealed((v) => !v)}
        >
          <Eye size={14} />
          {revealed ? 'Hide answer' : 'Reveal expression'}
        </button>
      </div>

      <p style={{ fontSize: 15.5, fontWeight: 600, lineHeight: 1.5 }}>
        {record.meaning || 'Recall this studied phrase or construct before revealing.'}
      </p>

      {revealed && (
        <div
          className="card-flat row-between"
          style={{ padding: '10px 14px', background: 'var(--ivory)', gap: 10 }}
        >
          <strong style={{ fontSize: 16 }}>{record.target}</strong>
          <SpeakButton text={record.target} label="Listen" title="Listen to expression" />
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button
          type="button"
          className="ghost"
          style={{ padding: '6px 10px', fontSize: 12.5 }}
          onClick={() => {
            playWrong();
            onResetToday();
          }}
        >
          <RotateCcw size={14} />
          Still tricky
        </button>
        <button
          type="button"
          className="primary"
          style={{ padding: '6px 12px', fontSize: 12.5 }}
          onClick={() => {
            playCorrect();
            onGotIt();
          }}
        >
          <Check size={14} />
          Got it
        </button>
      </div>
    </div>
  );
}

/* =========================================================
   MAIN REVIEW PAGE
   ========================================================= */
function CustomVocabReviewCard({
  entry,
  exiting,
  onGotIt,
  onResetToday,
  onSnooze,
}: {
  entry: CustomVocabEntry;
  exiting?: boolean;
  onGotIt: () => void;
  onResetToday: () => void;
  onSnooze: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const surfaceCls = entry.skill === 'speaking' ? 'surface-speaking' : 'surface-writing';

  return (
    <div className={`exercise-box ${surfaceCls} ${exiting ? 'review-card-exiting' : ''}`}>
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow">New vocabulary</span>
          <span
            className={`pill ${entry.skill === 'speaking' ? 'pill-rose' : 'pill-green'}`}
            style={{ fontSize: 11 }}
          >
            {entry.skill === 'speaking' ? 'Speaking' : 'Writing'}
          </span>
          <span className="pill" style={{ fontSize: 11 }}>
            {entry.senses.length} {entry.senses.length === 1 ? 'meaning' : 'meanings'}
          </span>
          {entry.contextLabel && (
            <span className="pill" style={{ fontSize: 11 }}>
              {entry.contextLabel}
            </span>
          )}
        </div>
        <SpeakButton text={entry.term} title="Listen to pronunciation" />
      </div>

      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <strong style={{ fontSize: 19 }}>{entry.term}</strong>
        {entry.phonetic && (
          <span className="muted" style={{ fontSize: 14 }}>
            {entry.phonetic}
          </span>
        )}
      </div>

      {!revealed ? (
        <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 13 }}>
            Recall all forms, meanings, and an example sentence before flipping.
          </span>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="primary" onClick={() => setRevealed(true)}>
              <Eye size={14} />
              Reveal meanings
            </button>
            <button type="button" className="ghost" onClick={onSnooze} title="Move to tomorrow">
              <CalendarArrowUp size={14} />
              Tomorrow
            </button>
          </div>
        </div>
      ) : (
        <div className="stack-sm">
          <div
            className="card-flat stack-sm"
            style={{ background: 'rgba(255,253,249,0.88)', padding: '12px 14px' }}
          >
            {entry.senses.map((sense, i) => (
              <div
                key={i}
                className="stack-xs"
                style={{
                  paddingTop: i > 0 ? 8 : 0,
                  borderTop: i > 0 ? '1px solid var(--divider)' : 'none',
                }}
              >
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span
                    className={`pill ${entry.skill === 'speaking' ? 'pill-rose' : 'pill-peach'}`}
                    style={{ fontSize: 11 }}
                  >
                    {sense.part_of_speech}
                  </span>
                  <span className="pill" style={{ fontSize: 11 }}>
                    {sense.register}
                  </span>
                </div>
                <div style={{ fontSize: 14.5, fontWeight: 500, lineHeight: 1.45 }}>
                  {sense.meaning}
                </div>
                <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <div className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, flex: 1 }}>
                    "{sense.example}"
                  </div>
                  <SpeakButton text={sense.example} title="Listen to example" />
                </div>
              </div>
            ))}

            {entry.personalNote && (
              <div
                style={{
                  paddingTop: 8,
                  borderTop: '1px solid var(--divider)',
                  fontSize: 13.5,
                  lineHeight: 1.5,
                }}
              >
                <span className="eyebrow" style={{ fontSize: 10, marginRight: 8 }}>
                  My note
                </span>
                <span>{entry.personalNote}</span>
              </div>
            )}
          </div>

          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  playCorrect();
                  onGotIt();
                }}
              >
                <Check size={14} />
                Got it
              </button>
              <button
                type="button"
                onClick={() => {
                  setRevealed(false);
                  onResetToday();
                }}
              >
                <RotateCcw size={14} />
                Still tricky
              </button>
            </div>
            <button type="button" className="ghost" onClick={onSnooze} title="Move to tomorrow">
              <CalendarArrowUp size={14} />
              Tomorrow
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReviewPage({ topics }: { topics: TopicMeta[] }) {
  const {
    snapshot,
    logAttempt,
    markMastery,
    reviewSpacedItem,
    resetSpacedItem,
    snoozeSpacedItem,
    removeSpacedItem,
    reviewNote,
    resetNote,
    snoozeNote,
    removeNote,
    reviewErrorLog,
    resetErrorLog,
    snoozeErrorLog,
    advanceSpeakingReview,
    resetSpeakingReviewToToday,
    saveSpeakingFeedbackBatch,
    advanceWritingReview,
    resetWritingReviewToToday,
    saveWritingSentenceFeedbackBatch,
    reviewCustomVocab,
    resetCustomVocab,
    snoozeCustomVocab,
  } = useLearner();

  const [mode, setMode] = useState<'due' | 'exercises' | 'notes'>('due');
  const [contextMap, setContextMap] = useState<Record<string, ContextOccurrence>>({});
  const [transfers, setTransfers] = useState<TransferPracticeItem[]>([]);
  const [overlaysByTopic, setOverlaysByTopic] = useState<Record<string, NormalizedTopicOverlay>>({});
  const [speakingFilesByName, setSpeakingFilesByName] = useState<
    Record<string, Sp1TopicData | Sp2CardData>
  >({});
  const requestedTopicsRef = useRef<Set<string>>(new Set());
  const requestedSpeakingFilesRef = useRef<Set<string>>(new Set());
  const [shuffleSeed, setShuffleSeed] = useState(0);

  // Smooth 1.2s green-hold exit IDs so cards turn green & stay briefly before gliding out
  const [exitingIds, setExitingIds] = useState<Record<string, boolean>>({});
  // Keep Speaking & Writing AI cards visible right after Re-grade so Mandy can read Gemini's feedback before dismissing
  const [pinnedSpeakingMap, setPinnedSpeakingMap] = useState<
    Record<string, SpeakingReviewQueueItem>
  >({});
  const [pinnedWritingMap, setPinnedWritingMap] = useState<
    Record<string, WritingReviewQueueItem>
  >({});
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const t of timersRef.current) window.clearTimeout(t);
    };
  }, []);

  const triggerDelayedExit = useCallback((id: string, commitFn: () => void | Promise<void>) => {
    setExitingIds((prev) => ({ ...prev, [id]: true }));
    const tid = window.setTimeout(async () => {
      await commitFn();
      setExitingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, EXIT_HOLD_MS);
    timersRef.current.push(tid);
  }, []);

  const markVisualExitingOnly = useCallback((id: string) => {
    setExitingIds((prev) => ({ ...prev, [id]: true }));
    const tid = window.setTimeout(() => {
      setExitingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, EXIT_HOLD_MS + 150);
    timersRef.current.push(tid);
  }, []);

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

  // Load needed Writing topic overlays for due Writing exercises (guarded against infinite re-fetch loops)
  useEffect(() => {
    const neededTopicIds = new Set<string>();
    for (const att of summary.dueExercises) {
      if (
        att.topicId &&
        !att.kind.startsWith('sp_') &&
        !overlaysByTopic[att.topicId] &&
        !requestedTopicsRef.current.has(att.topicId)
      ) {
        neededTopicIds.add(att.topicId);
      }
    }
    if (neededTopicIds.size === 0) return;

    const metas = topics.filter((t) => neededTopicIds.has(t.topic_id));
    for (const tid of neededTopicIds) requestedTopicsRef.current.add(tid);
    if (metas.length === 0) return;

    let cancelled = false;
    Promise.all(
      metas.map((m) =>
        loadTopicOverlay(m)
          .then((ov) => [m.topic_id, ov] as const)
          .catch(() => null)
      )
    ).then((entries) => {
      if (cancelled) return;
      const valid = entries.filter((e): e is readonly [string, NormalizedTopicOverlay] => Boolean(e));
      if (valid.length === 0) return;
      setOverlaysByTopic((prev) => {
        const next = { ...prev };
        for (const [tid, ov] of valid) next[tid] = ov;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [summary.dueExercises, topics, overlaysByTopic]);

  // Load needed Speaking JSON files for due Speaking local drills (guarded against infinite re-fetch loops)
  useEffect(() => {
    const neededFiles = new Set<string>();
    for (const att of summary.dueExercises) {
      if (att.kind.startsWith('sp_')) {
        const fileName = att.itemId.split(':')[0];
        if (
          fileName &&
          fileName.endsWith('.json') &&
          !speakingFilesByName[fileName] &&
          !requestedSpeakingFilesRef.current.has(fileName)
        ) {
          neededFiles.add(fileName);
        }
      }
    }
    if (neededFiles.size === 0) return;
    for (const f of neededFiles) requestedSpeakingFilesRef.current.add(f);

    let cancelled = false;
    Promise.all(
      Array.from(neededFiles).map((fname) =>
        loadSpeakingFile(fname)
          .then((loaded) => [fname, loaded] as const)
          .catch(() => null)
      )
    ).then((results) => {
      if (cancelled) return;
      const valid = results.filter(
        (r): r is readonly [string, Sp1TopicData | Sp2CardData] => Boolean(r)
      );
      if (valid.length === 0) return;
      setSpeakingFilesByName((prev) => {
        const next = { ...prev };
        for (const [fname, loaded] of valid) next[fname] = loaded;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [summary.dueExercises, speakingFilesByName]);

  const topicIdByName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of topics) map[t.key.toLowerCase()] = t.topic_id;
    return map;
  }, [topics]);

  const transferById = useMemo(
    () => new Map(transfers.map((t) => [t.id, t])),
    [transfers]
  );

  // Resolve a missed Speaking local drill from its loaded JSON file
  const resolveSpeakingLocalAttempt = (att: AttemptRecord): ResolvedSpeakingLocalItem | null => {
    if (
      att.kind !== 'sp_gap_fill' &&
      att.kind !== 'sp_error_correction' &&
      att.kind !== 'sp_reconstruction'
    ) {
      return null;
    }
    const parts = att.itemId.split(':');
    if (parts.length < 4) return null;
    const [fileName, secId, , rawId] = parts;
    const loaded = speakingFilesByName[fileName];
    if (!loaded) return null;

    const isSp1 = 'exercises' in loaded;
    const topicTitle = isSp1 ? (loaded as Sp1TopicData).topic : (loaded as Sp2CardData).prompt;
    let targetBlock: SpeakingExerciseBlock | undefined;

    if (isSp1) {
      const orderNum = Number(secId.replace(/^ex_/, ''));
      targetBlock = (loaded as Sp1TopicData).exercises?.find((e) => e.order === orderNum);
    } else {
      const sp2 = loaded as Sp2CardData;
      if (secId.startsWith('cons_')) {
        const orderNum = Number(secId.replace(/^cons_/, ''));
        targetBlock = sp2.consolidation_exercises?.find((e) => e.order === orderNum);
      } else {
        for (const part of sp2.parts || []) {
          for (const ex of part.exercises || []) {
            if (`${part.part_id}_ex_${ex.order}` === secId) {
              targetBlock = ex;
              break;
            }
          }
          if (targetBlock) break;
        }
      }
    }
    if (!targetBlock) return null;

    if (att.kind === 'sp_gap_fill') {
      const it = (targetBlock.items as SpeakingGapFillItem[]).find((x) => x.id === rawId);
      if (!it) return null;
      return {
        itemId: att.itemId,
        kind: 'sp_gap_fill',
        topicId: att.topicId,
        topicTitle,
        prompt: it.prompt,
        targetSentence: it.full_sentence,
        helperNote: it.note,
        checkFn: (val) => gradeGapFill(val, it.answers, it.full_sentence),
      };
    }

    if (att.kind === 'sp_error_correction') {
      const it = (targetBlock.items as SpeakingErrorCorrectionItem[]).find((x) => x.id === rawId);
      if (!it) return null;
      return {
        itemId: att.itemId,
        kind: 'sp_error_correction',
        topicId: att.topicId,
        topicTitle,
        prompt: it.flawed,
        targetSentence: it.corrected,
        helperNote: it.focus,
        checkFn: (val) => gradeErrorCorrection(val, it.flawed, it.corrected),
      };
    }

    const it = (targetBlock.items as SpeakingReconstructionItem[]).find((x) => x.id === rawId);
    if (!it) return null;
    return {
      itemId: att.itemId,
      kind: 'sp_reconstruction',
      topicId: att.topicId,
      topicTitle,
      prompt: 'Rebuild the complete natural sentence from these cues:',
      cues: it.cues,
      targetSentence: it.answer,
      checkFn: (val) => gradeReconstruction(val, it.answer),
    };
  };

  // Resolve any due Writing or Speaking local exercise attempt into a FRESH interactive card
  const renderDueAttemptCard = (att: AttemptRecord, idx: number, useDelay: boolean): React.ReactNode => {
    const hint = lastHintForAttempt(att);
    const cardKey = `att:${att.itemId}`;
    const isExiting = Boolean(exitingIds[cardKey]);
    const delayMs = useDelay ? EXIT_HOLD_MS : 0;

    if (att.kind.startsWith('sp_')) {
      const resolved = resolveSpeakingLocalAttempt(att);
      if (!resolved) return null;
      return (
        <SpeakingLocalReviewCard
          key={`due-${att.itemId}-${shuffleSeed}`}
          item={resolved}
          lastHint={hint}
          exiting={isExiting}
          onPassed={(answer) => {
            if (useDelay) {
              triggerDelayedExit(cardKey, () =>
                logAttempt({
                  itemId: att.itemId,
                  kind: att.kind,
                  topicId: att.topicId,
                  correct: true,
                  assisted: false,
                  answer,
                  rating: 'correct',
                })
              );
            } else {
              logAttempt({
                itemId: att.itemId,
                kind: att.kind,
                topicId: att.topicId,
                correct: true,
                assisted: false,
                answer,
                rating: 'correct',
              });
            }
          }}
          onMissed={(answer) => {
            logAttempt({
              itemId: att.itemId,
              kind: att.kind,
              topicId: att.topicId,
              correct: false,
              assisted: false,
              answer,
              rating: 'revisit',
            });
          }}
        />
      );
    }

    if (att.kind === 'transfer') {
      const tr = transferById.get(att.itemId);
      if (tr) {
        const occ = contextMap[tr.target_context_id];
        return (
          <div
            key={`due-${att.itemId}-${shuffleSeed}`}
            className={`surface-writing ${isExiting ? 'review-card-exiting' : ''}`}
            style={{ borderRadius: 16 }}
          >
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
              deferPersistMs={delayMs}
              onRated={(ok) => {
                if (ok && useDelay) markVisualExitingOnly(cardKey);
              }}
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
          <div
            key={`due-${att.itemId}-${shuffleSeed}`}
            className={`surface-writing ${isExiting ? 'review-card-exiting' : ''}`}
            style={{ borderRadius: 16 }}
          >
            <SentenceEditor
              itemId={sr.id}
              kind="source_rewrite"
              topicId={att.topicId}
              eyebrow={`Construct ${idx + 1}`}
              lastStatusHint={hint}
              freshReviewMode
              deferPersistMs={delayMs}
              onRated={(ok) => {
                if (ok && useDelay) markVisualExitingOnly(cardKey);
              }}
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
          (l) =>
            (l.recall_id && l.recall_id === att.itemId) ||
            `${l.id}-RECALL` === att.itemId ||
            `${l.id}-R` === att.itemId ||
            `${l.id}-REV` === att.itemId
        );
        if (lang) {
          const expected = extractExpectedRecallAnswer(
            lang.example,
            lang.recall_prompt,
            lang.surface_answer,
            lang.target
          );
          return (
            <div
              key={`due-${att.itemId}-${shuffleSeed}`}
              className={`surface-writing ${isExiting ? 'review-card-exiting' : ''}`}
              style={{ borderRadius: 16 }}
            >
              <ShortTextExercise
                itemId={att.itemId}
                kind="recall"
                topicId={att.topicId}
                unitId={u.id}
                contextId={lang.id}
                eyebrow={`Recall ${idx + 1}`}
                lastStatusHint={hint}
                freshReviewMode
                deferPersistMs={delayMs}
                onResult={(ok) => {
                  if (ok && useDelay) markVisualExitingOnly(cardKey);
                }}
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
            <div
              key={`due-${att.itemId}-${shuffleSeed}`}
              className={`surface-writing ${isExiting ? 'review-card-exiting' : ''}`}
              style={{ borderRadius: 16 }}
            >
              <ShortTextExercise
                itemId={prec.id}
                kind="precision"
                topicId={att.topicId}
                unitId={u.id}
                eyebrow={`Precision ${idx + 1}`}
                lastStatusHint={hint}
                freshReviewMode
                deferPersistMs={delayMs}
                onResult={(ok) => {
                  if (ok && useDelay) markVisualExitingOnly(cardKey);
                }}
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
            <div
              key={`due-${att.itemId}-${shuffleSeed}`}
              className={`surface-writing ${isExiting ? 'review-card-exiting' : ''}`}
              style={{ borderRadius: 16 }}
            >
              <SentenceEditor
                itemId={rw.id}
                kind="rewrite"
                topicId={att.topicId}
                unitId={u.id}
                contextId={rw.language_id}
                eyebrow={`Rewrite ${idx + 1}`}
                lastStatusHint={hint}
                freshReviewMode
                deferPersistMs={delayMs}
                onRated={(ok) => {
                  if (ok && useDelay) markVisualExitingOnly(cardKey);
                }}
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

  // Combine due Speaking AI items + any item Mandy just re-graded in this session so feedback stays readable
  const visibleDueSpeaking = useMemo(() => {
    const map = new Map<string, SpeakingReviewQueueItem>();
    for (const it of summary.dueSpeakingReview) map.set(it.queue_id, it);
    for (const [qid, pinned] of Object.entries(pinnedSpeakingMap)) {
      if (!map.has(qid)) map.set(qid, pinned);
    }
    return Array.from(map.values());
  }, [summary.dueSpeakingReview, pinnedSpeakingMap]);

  const visibleDueWriting = useMemo(() => {
    const map = new Map<string, WritingReviewQueueItem>();
    for (const it of summary.dueWritingReview) map.set(it.queue_id, it);
    for (const [qid, pinned] of Object.entries(pinnedWritingMap)) {
      if (!map.has(qid)) map.set(qid, pinned);
    }
    return Array.from(map.values());
  }, [summary.dueWritingReview, pinnedWritingMap]);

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
    .map((att, idx) => renderDueAttemptCard(att, idx, true))
    .filter(Boolean);

  const practiceExerciseCards = summary.dueExercises
    .map((att, idx) => renderDueAttemptCard(att, idx, false))
    .filter(Boolean);

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Review</h1>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="segmented">
            <button
              type="button"
              className={mode === 'due' ? 'active' : ''}
              onClick={() => setMode('due')}
            >
              Due today ({summary.totalDue})
            </button>
            <button
              type="button"
              className={mode === 'exercises' ? 'active' : ''}
              onClick={() => setMode('exercises')}
            >
              Exercises
            </button>
            <button
              type="button"
              className={mode === 'notes' ? 'active' : ''}
              onClick={() => setMode('notes')}
            >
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

      {/* TAB 1: UNIFIED DAILY REVIEW (FRESH CARDS + 1.2s GREEN HOLD + WRONG -> +0) */}
      {mode === 'due' && (
        <div className="stack-lg">
          {summary.totalDue === 0 &&
          visibleDueSpeaking.length === 0 &&
          visibleDueWriting.length === 0 ? (
            <div className="card stack-sm">
              <h3>You have nothing to review today.</h3>
              <p className="muted" style={{ fontSize: 14.5 }}>
                All scheduled Speaking, Writing, vocabulary, error logs, and notes are caught up.
              </p>
            </div>
          ) : (
            <>
              {/* 1. Speaking Prompts & Transfers due today */}
              {visibleDueSpeaking.length > 0 && (
                <section className="stack-md">
                  <div className="eyebrow">Speaking due today</div>
                  {visibleDueSpeaking.map((item) => {
                    const cardKey = `spai:${item.queue_id}`;
                    const wasPinned = Boolean(pinnedSpeakingMap[item.queue_id]);
                    return (
                      <SpeakingReviewCard
                        key={item.queue_id}
                        item={item}
                        exiting={Boolean(exitingIds[cardKey])}
                        onGotIt={() => {
                          triggerDelayedExit(cardKey, async () => {
                            if (wasPinned) {
                              setPinnedSpeakingMap((prev) => {
                                const next = { ...prev };
                                delete next[item.queue_id];
                                return next;
                              });
                            } else {
                              await advanceSpeakingReview(item.queue_id);
                            }
                          });
                        }}
                        onResetToday={() => {
                          setPinnedSpeakingMap((prev) => {
                            const next = { ...prev };
                            delete next[item.queue_id];
                            return next;
                          });
                          resetSpeakingReviewToToday(item.queue_id);
                        }}
                        onUpdatedFeedback={async (updated) => {
                          await saveSpeakingFeedbackBatch({ [item.queue_id]: updated });
                          setPinnedSpeakingMap((prev) => ({
                            ...prev,
                            [item.queue_id]: {
                              ...item,
                              last_status: updated.status,
                              saved_feedback: updated,
                            },
                          }));
                          await advanceSpeakingReview(item.queue_id, updated);
                        }}
                      />
                    );
                  })}
                </section>
              )}

              {/* 1b. Writing AI Drills (Rewrites / Transfers / Construct Practice) due today */}
              {visibleDueWriting.length > 0 && (
                <section className="stack-md">
                  <div className="eyebrow">Writing drills due today</div>
                  {visibleDueWriting.map((item) => {
                    const cardKey = `wrai:${item.queue_id}`;
                    const wasPinned = Boolean(pinnedWritingMap[item.queue_id]);
                    return (
                      <WritingReviewCard
                        key={item.queue_id}
                        item={item}
                        exiting={Boolean(exitingIds[cardKey])}
                        onGotIt={() => {
                          triggerDelayedExit(cardKey, async () => {
                            if (wasPinned) {
                              setPinnedWritingMap((prev) => {
                                const next = { ...prev };
                                delete next[item.queue_id];
                                return next;
                              });
                            } else {
                              await advanceWritingReview(item.queue_id);
                            }
                          });
                        }}
                        onResetToday={() => {
                          setPinnedWritingMap((prev) => {
                            const next = { ...prev };
                            delete next[item.queue_id];
                            return next;
                          });
                          resetWritingReviewToToday(item.queue_id);
                        }}
                        onUpdatedFeedback={async (updated) => {
                          await saveWritingSentenceFeedbackBatch({ [item.item_id]: updated });
                          setPinnedWritingMap((prev) => ({
                            ...prev,
                            [item.queue_id]: {
                              ...item,
                              last_status: updated.status,
                              saved_feedback: updated,
                            },
                          }));
                          await advanceWritingReview(item.queue_id, updated);
                        }}
                      />
                    );
                  })}
                </section>
              )}

              {/* 2. Error Log items due today */}
              {summary.dueErrorLogs.length > 0 && (
                <section className="stack-md">
                  <div className="eyebrow">Error log due today</div>
                  <div className="stack-sm">
                    {summary.dueErrorLogs.map((entry) => {
                      const cardKey = `err:${entry.id}`;
                      return (
                        <ErrorLogReviewCard
                          key={entry.id}
                          entry={entry}
                          exiting={Boolean(exitingIds[cardKey])}
                          onGotIt={() =>
                            triggerDelayedExit(cardKey, () => reviewErrorLog(entry.id))
                          }
                          onResetToday={() => resetErrorLog(entry.id)}
                          onSnooze={() => snoozeErrorLog(entry.id)}
                        />
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 3. Writing, Vocabulary & Speaking Local Exercises due today */}
              {(dueExerciseCards.length > 0 ||
                dueVocabCards.length > 0 ||
                summary.dueSpeakingVocab.length > 0 ||
                summary.dueCustomVocab.length > 0) && (
                <section className="stack-md">
                  <div className="eyebrow">Exercises & vocabulary due today</div>
                  {summary.dueCustomVocab.map((cv) => {
                    const cardKey = `cv:${cv.id}`;
                    return (
                      <CustomVocabReviewCard
                        key={`due-cv-${cv.id}-${shuffleSeed}`}
                        entry={cv}
                        exiting={Boolean(exitingIds[cardKey])}
                        onGotIt={() =>
                          triggerDelayedExit(cardKey, () => reviewCustomVocab(cv.id))
                        }
                        onResetToday={() => resetCustomVocab(cv.id)}
                        onSnooze={() => snoozeCustomVocab(cv.id)}
                      />
                    );
                  })}
                  {dueExerciseCards}
                  {dueVocabCards.map((m, idx) => {
                    const occ = contextMap[m.contextId];
                    const cardKey = `vocab:${m.contextId}`;
                    if (!occ) {
                      return (
                        <MasteryFlashcardReview
                          key={`due-m-${m.contextId}-${shuffleSeed}`}
                          record={m}
                          exiting={Boolean(exitingIds[cardKey])}
                          onGotIt={() =>
                            triggerDelayedExit(cardKey, () =>
                              markMastery({
                                contextId: m.contextId,
                                topicId: m.topicId,
                                unitId: m.unitId,
                                target: m.target,
                                meaning: m.meaning,
                                outcome: 'correct',
                              })
                            )
                          }
                          onResetToday={() =>
                            markMastery({
                              contextId: m.contextId,
                              topicId: m.topicId,
                              unitId: m.unitId,
                              target: m.target,
                              meaning: m.meaning,
                              outcome: 'wrong',
                            })
                          }
                        />
                      );
                    }
                    const tid = topicIdByName[occ.topic.toLowerCase()] || m.topicId;
                    const expected = extractExpectedRecallAnswer(
                      occ.example,
                      occ.recall_prompt,
                      occ.surface_answer,
                      occ.target
                    );
                    return (
                      <div
                        key={`due-v-${m.contextId}-${shuffleSeed}`}
                        className={`surface-writing ${
                          exitingIds[cardKey] ? 'review-card-exiting' : ''
                        }`}
                        style={{ borderRadius: 16 }}
                      >
                        <ShortTextExercise
                          itemId={`${m.contextId}-RECALL`}
                          kind="recall"
                          topicId={tid}
                          unitId={occ.unit_id}
                          contextId={occ.id}
                          eyebrow={`Vocabulary ${idx + 1}`}
                          freshReviewMode
                          deferPersistMs={EXIT_HOLD_MS}
                          onResult={(ok) => {
                            if (ok) markVisualExitingOnly(cardKey);
                          }}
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
                  {summary.dueSpeakingVocab.map((m) => {
                    const cardKey = `spv:${m.contextId}`;
                    return (
                      <MasteryFlashcardReview
                        key={`due-spv-${m.contextId}-${shuffleSeed}`}
                        record={m}
                        exiting={Boolean(exitingIds[cardKey])}
                        onGotIt={() =>
                          triggerDelayedExit(cardKey, () =>
                            markMastery({
                              contextId: m.contextId,
                              topicId: m.topicId,
                              unitId: m.unitId,
                              target: m.target,
                              meaning: m.meaning,
                              outcome: 'correct',
                            })
                          )
                        }
                        onResetToday={() =>
                          markMastery({
                            contextId: m.contextId,
                            topicId: m.topicId,
                            unitId: m.unitId,
                            target: m.target,
                            meaning: m.meaning,
                            outcome: 'wrong',
                          })
                        }
                      />
                    );
                  })}
                </section>
              )}

              {/* 4. Notes due today (1.2s green hold on Reviewed) */}
              {(summary.dueSpaced.length > 0 || summary.dueNotes.length > 0) && (
                <section className="stack-md">
                  <div className="eyebrow">Notes due today</div>
                  <div className="stack-sm">
                    {summary.dueNotes.map((note) => {
                      const cardKey = `note:${note.id}`;
                      return (
                        <SpacedReviewCard
                          key={note.id}
                          tag={note.scope === 'speaking' ? 'speaking' : note.scope === 'general' || note.scope === 'learned' ? 'general' : 'writing'}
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
                          exiting={Boolean(exitingIds[cardKey])}
                          onReview={() =>
                            triggerDelayedExit(cardKey, () => reviewNote(note.id))
                          }
                          onResetToday={() => resetNote(note.id)}
                          onSnooze={() => snoozeNote(note.id)}
                          onDelete={() => removeNote(note.id)}
                        />
                      );
                    })}
                    {summary.dueSpaced.map((item) => {
                      const cardKey = `sr:${item.id}`;
                      return (
                        <SpacedReviewCard
                          key={item.id}
                          tag="general"
                          body={item.text}
                          stageIndex={item.stageIndex}
                          nextDueDate={item.nextDueDate}
                          todayKey={todayKey}
                          exiting={Boolean(exitingIds[cardKey])}
                          onReview={() =>
                            triggerDelayedExit(cardKey, () => reviewSpacedItem(item.id))
                          }
                          onResetToday={() => resetSpacedItem(item.id)}
                          onSnooze={() => snoozeSpacedItem(item.id)}
                          onDelete={() => removeSpacedItem(item.id)}
                        />
                      );
                    })}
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
          {snapshot.speakingReviewQueue.length > 0 && (
            <section className="stack-md">
              <div className="eyebrow">Speaking review deck</div>
              {snapshot.speakingReviewQueue.map((item) => (
                <SpeakingReviewCard
                  key={item.queue_id}
                  item={item}
                  onGotIt={() => advanceSpeakingReview(item.queue_id)}
                  onResetToday={() => resetSpeakingReviewToToday(item.queue_id)}
                  onUpdatedFeedback={async (updated) => {
                    await saveSpeakingFeedbackBatch({ [item.queue_id]: updated });
                    await advanceSpeakingReview(item.queue_id, updated);
                  }}
                />
              ))}
            </section>
          )}

          {practiceExerciseCards.length > 0 && (
            <section className="stack-md">
              <div className="eyebrow">Marked to revisit & missed exercises</div>
              {practiceExerciseCards}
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
                    itemId={`${m.contextId}-RECALL`}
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
