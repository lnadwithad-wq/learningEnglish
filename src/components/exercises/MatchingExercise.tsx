/**
 * MatchingExercise.tsx
 *
 * Interactive Expression <-> Meaning matching board:
 *  - Bidirectional click-to-match (click expression -> click meaning, or vice versa)
 *  - Full drag-and-drop (drag either side onto the other)
 *  - Correct pairs immediately freeze/lock in calm green with a pair badge
 *  - Plays ascending C-major scale notes (do, re, mi, fa, sol, la, ti, do...) via Web Audio API
 *  - Exact ID-based checking (immune to shuffling bugs)
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import type { LanguageItem, MatchingOption } from '../../types/curriculum';

// Ascending C-major scale frequencies across two octaves (C4 -> C6)
const SCALE_NOTES = [
  261.63, // C4 (do)
  293.66, // D4 (re)
  329.63, // E4 (mi)
  349.23, // F4 (fa)
  392.0,  // G4 (sol)
  440.0,  // A4 (la)
  493.88, // B4 (ti)
  523.25, // C5 (do)
  587.33, // D5 (re)
  659.25, // E5 (mi)
  698.46, // F5 (fa)
  783.99, // G5 (sol)
  880.0,  // A5 (la)
  987.77, // B5 (ti)
  1046.5, // C6 (do)
];

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isCorrectPair(
  exprId: string,
  option: MatchingOption,
  matchingKey: Record<string, string>
): boolean {
  if (option.target_id) return option.target_id === exprId;
  const expected = matchingKey[exprId];
  return Boolean(expected && option.label === expected);
}

/**
 * Independently shuffles BOTH columns (expressions and definitions) so Matching
 * never mirrors the Recall / Language tab order, and avoids placing a matching
 * pair directly across from each other on the same row.
 */
function buildShuffledColumns(
  language: LanguageItem[],
  options: MatchingOption[],
  matchingKey: Record<string, string>
): { exprs: LanguageItem[]; opts: MatchingOption[] } {
  let exprs = shuffleArray(language);
  // Ensure expressions aren't left in the exact Recall order when there are 3+ items
  if (language.length > 2 && exprs.every((e, i) => e.id === language[i].id)) {
    exprs = [...exprs.slice(1), exprs[0]];
  }

  const opts = shuffleArray(options);
  // Nudge away any accidental same-row direct match when possible
  if (opts.length > 1) {
    const len = Math.min(exprs.length, opts.length);
    for (let i = 0; i < len; i++) {
      if (isCorrectPair(exprs[i].id, opts[i], matchingKey)) {
        const swapIdx = (i + 1) % opts.length;
        [opts[i], opts[swapIdx]] = [opts[swapIdx], opts[i]];
      }
    }
  }
  return { exprs, opts };
}

interface MatchingExerciseProps {
  topicId: string;
  unitId: string;
  language: LanguageItem[];
  options: MatchingOption[];
  matchingKey: Record<string, string>;
  onComplete?: (score: number, total: number) => void;
}

export function MatchingExercise({
  topicId,
  unitId,
  language,
  options,
  matchingKey,
  onComplete,
}: MatchingExerciseProps) {
  const { snapshot, logAttempt, clearAttempts, markMastery } = useLearner();

  const buildInitialMatches = () => {
    const savedMatches: Array<{ exprId: string; optLabel: string; updatedAt: number }> = [];
    for (const item of language) {
      const att = snapshot.attempts[`${item.id}-MATCH`];
      if (att && att.answer) {
        const opt = options.find((o) => o.label === att.answer);
        if (opt && isCorrectPair(item.id, opt, matchingKey)) {
          savedMatches.push({ exprId: item.id, optLabel: opt.label, updatedAt: att.updatedAt });
        }
      }
    }
    savedMatches.sort((a, b) => a.updatedAt - b.updatedAt);
    const map: Record<string, { optLabel: string; pairNum: number }> = {};
    savedMatches.forEach((m, idx) => {
      map[m.exprId] = { optLabel: m.optLabel, pairNum: idx + 1 };
    });
    return map;
  };

  const initialColumns = useMemo(
    () => buildShuffledColumns(language, options, matchingKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [shuffledLanguage, setShuffledLanguage] = useState<LanguageItem[]>(initialColumns.exprs);
  const [shuffledOptions, setShuffledOptions] = useState<MatchingOption[]>(initialColumns.opts);
  // Maps matched expressionId -> { optLabel, pairNumber } (hydrated from IndexedDB!)
  const [matchedByExpr, setMatchedByExpr] = useState<
    Record<string, { optLabel: string; pairNum: number }>
  >(() => buildInitialMatches());
  const [selectedExprId, setSelectedExprId] = useState<string | null>(null);
  const [selectedOptLabel, setSelectedOptLabel] = useState<string | null>(null);
  const [wrongPair, setWrongPair] = useState<{ exprId: string; optLabel: string } | null>(null);
  const [dragState, setDragState] = useState<{ side: 'expr' | 'opt'; id: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ side: 'expr' | 'opt'; id: string } | null>(null);
  const [missedIds, setMissedIds] = useState<Record<string, boolean>>({});
  const [soundEnabled, setSoundEnabled] = useState(true);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const wrongTimerRef = useRef<number | null>(null);
  const lastUnitIdRef = useRef<string>(unitId);

  // Restore saved matches and reshuffle both columns whenever unit changes
  useEffect(() => {
    if (lastUnitIdRef.current !== unitId) {
      lastUnitIdRef.current = unitId;
      const next = buildShuffledColumns(language, options, matchingKey);
      setShuffledLanguage(next.exprs);
      setShuffledOptions(next.opts);
      setMatchedByExpr(buildInitialMatches());
      setSelectedExprId(null);
      setSelectedOptLabel(null);
      setWrongPair(null);
      setDragState(null);
      setDropTarget(null);
      setMissedIds({});
    }
    return () => {
      if (wrongTimerRef.current) window.clearTimeout(wrongTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitId]);

  const matchedOptToPairNum = useMemo(() => {
    const map: Record<string, number> = {};
    for (const val of Object.values(matchedByExpr)) {
      map[val.optLabel] = val.pairNum;
    }
    return map;
  }, [matchedByExpr]);

  const getAudioCtx = (): AudioContext | null => {
    if (!soundEnabled) return null;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  };

  const playNote = (stepIndex: number) => {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const freq = SCALE_NOTES[stepIndex % SCALE_NOTES.length];
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
    } catch {
      // Audio playback failure should never break matching state
    }
  };

  const playVictoryChord = () => {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const now = ctx.currentTime + i * 0.07;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.14, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.5);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.52);
      });
    } catch {
      // Ignore audio errors
    }
  };

  const playWrongTone = () => {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(195, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.16);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    } catch {
      // Ignore audio errors
    }
  };

  const evaluatePair = (exprId: string, optLabel: string) => {
    // Strictly ignore already-frozen items
    if (matchedByExpr[exprId] || matchedOptToPairNum[optLabel] !== undefined) {
      setSelectedExprId(null);
      setSelectedOptLabel(null);
      return;
    }

    const expr = language.find((l) => l.id === exprId);
    const opt = shuffledOptions.find((o) => o.label === optLabel);
    if (!expr || !opt) return;

    const right = isCorrectPair(expr.id, opt, matchingKey);

    // Always clear active selections immediately so the user never gets stuck
    setSelectedExprId(null);
    setSelectedOptLabel(null);

    if (right) {
      const prevCount = Object.keys(matchedByExpr).length;
      const nextPairNum = prevCount + 1;
      const nextMatched = {
        ...matchedByExpr,
        [expr.id]: { optLabel: opt.label, pairNum: nextPairNum },
      };
      setMatchedByExpr(nextMatched);
      setWrongPair(null);

      if (nextPairNum === language.length) {
        playVictoryChord();
        const firstTryCorrect = language.filter((l) => !missedIds[l.id]).length;
        onComplete?.(firstTryCorrect, language.length);
      } else {
        playNote(prevCount);
      }

      const hadMiss = Boolean(missedIds[expr.id]);
      logAttempt({
        itemId: `${expr.id}-MATCH`,
        kind: 'matching',
        topicId,
        unitId,
        correct: !hadMiss,
        assisted: false,
        answer: opt.label,
      });
      markMastery({
        contextId: expr.id,
        topicId,
        unitId,
        target: expr.target,
        meaning: expr.meaning,
        minStage: 2,
        outcome: hadMiss ? 'assisted' : 'correct',
      });
    } else {
      playWrongTone();
      setMissedIds((prev) => ({ ...prev, [expr.id]: true }));
      setWrongPair({ exprId: expr.id, optLabel: opt.label });
      if (wrongTimerRef.current) window.clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = window.setTimeout(() => setWrongPair(null), 480);
    }
  };

  const handleExprClick = (exprId: string) => {
    if (matchedByExpr[exprId]) return; // frozen
    if (selectedOptLabel) {
      evaluatePair(exprId, selectedOptLabel);
      return;
    }
    setSelectedExprId((curr) => (curr === exprId ? null : exprId));
  };

  const handleOptClick = (optLabel: string) => {
    if (matchedOptToPairNum[optLabel] !== undefined) return; // frozen
    if (selectedExprId) {
      evaluatePair(selectedExprId, optLabel);
      return;
    }
    setSelectedOptLabel((curr) => (curr === optLabel ? null : optLabel));
  };

  const handleReset = async () => {
    await clearAttempts(language.map((l) => `${l.id}-MATCH`));
    const next = buildShuffledColumns(language, options, matchingKey);
    setShuffledLanguage(next.exprs);
    setShuffledOptions(next.opts);
    setMatchedByExpr({});
    setSelectedExprId(null);
    setSelectedOptLabel(null);
    setWrongPair(null);
    setDragState(null);
    setDropTarget(null);
    setMissedIds({});
  };

  const matchedCount = Object.keys(matchedByExpr).length;
  const allDone = language.length > 0 && matchedCount === language.length;

  return (
    <div className="stack-md">
      <div className="row-between">
        <p className="muted" style={{ fontSize: 13.5 }}>
          Click or drag an expression onto its meaning. Correct pairs lock in place.
        </p>
        <div className="row">
          {allDone && <span className="pill pill-green">All matched</span>}
          <button
            type="button"
            className="ghost"
            onClick={() => setSoundEnabled((s) => !s)}
            title={soundEnabled ? 'Mute sounds' : 'Enable scale sounds'}
          >
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            {soundEnabled ? 'Sound on' : 'Muted'}
          </button>
          <button type="button" onClick={handleReset}>
            <RotateCcw size={14} />
            Reset
          </button>
        </div>
      </div>

      {/* 30:70 Row-Aligned Matching Grid (equal height per line) */}
      <div className="match-board">
        <div className="eyebrow">Expressions</div>
        <div className="eyebrow">Definitions</div>

        {Array.from({ length: Math.max(shuffledLanguage.length, shuffledOptions.length) }).map((_, rowIdx) => {
          const item = shuffledLanguage[rowIdx];
          const opt = shuffledOptions[rowIdx];

          const matchInfo = item ? matchedByExpr[item.id] : undefined;
          const exprMatched = Boolean(matchInfo);
          const exprSelected = item ? selectedExprId === item.id : false;
          const exprWrong = item ? wrongPair?.exprId === item.id : false;
          const exprDrop =
            item && dropTarget?.side === 'expr' && dropTarget.id === item.id && !exprMatched;

          const pairNum = opt ? matchedOptToPairNum[opt.label] : undefined;
          const optMatched = pairNum !== undefined;
          const optSelected = opt ? selectedOptLabel === opt.label : false;
          const optWrong = opt ? wrongPair?.optLabel === opt.label : false;
          const optDrop =
            opt && dropTarget?.side === 'opt' && dropTarget.id === opt.label && !optMatched;

          return (
            <React.Fragment key={`${item?.id ?? 'none'}-${opt?.label ?? 'none'}-${rowIdx}`}>
              {item ? (
                <div
                  role="button"
                  tabIndex={exprMatched ? -1 : 0}
                  aria-disabled={exprMatched}
                  draggable={!exprMatched}
                  className={`match-card match-term ${exprMatched ? 'matched' : ''} ${
                    exprSelected ? 'selected' : ''
                  } ${exprWrong ? 'wrong' : ''} ${exprDrop ? 'drop-target' : ''}`}
                  onClick={() => handleExprClick(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleExprClick(item.id);
                    }
                  }}
                  onDragStart={(e) => {
                    if (exprMatched) {
                      e.preventDefault();
                      return;
                    }
                    setDragState({ side: 'expr', id: item.id });
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `expr:${item.id}`);
                  }}
                  onDragOver={(e) => {
                    if (!exprMatched && dragState?.side === 'opt') {
                      e.preventDefault();
                      setDropTarget({ side: 'expr', id: item.id });
                    }
                  }}
                  onDragLeave={() => {
                    if (dropTarget?.id === item.id) setDropTarget(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropTarget(null);
                    const payload = e.dataTransfer.getData('text/plain');
                    const optLabel =
                      dragState?.side === 'opt'
                        ? dragState.id
                        : payload.startsWith('opt:')
                        ? payload.slice(4)
                        : null;
                    setDragState(null);
                    if (optLabel && !exprMatched) evaluatePair(item.id, optLabel);
                  }}
                  onDragEnd={() => {
                    setDragState(null);
                    setDropTarget(null);
                  }}
                >
                  <span>{item.target}</span>
                  {exprMatched && matchInfo && (
                    <span
                      className="pill pill-green"
                      style={{ flexShrink: 0, minWidth: 26, justifyContent: 'center', padding: '2px 7px' }}
                    >
                      {matchInfo.pairNum}
                    </span>
                  )}
                </div>
              ) : (
                <div />
              )}

              {opt ? (
                <div
                  role="button"
                  tabIndex={optMatched ? -1 : 0}
                  aria-disabled={optMatched}
                  draggable={!optMatched}
                  className={`match-card ${optMatched ? 'matched' : ''} ${
                    optSelected ? 'selected' : ''
                  } ${optWrong ? 'wrong' : ''} ${optDrop ? 'drop-target' : ''}`}
                  onClick={() => handleOptClick(opt.label)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOptClick(opt.label);
                    }
                  }}
                  onDragStart={(e) => {
                    if (optMatched) {
                      e.preventDefault();
                      return;
                    }
                    setDragState({ side: 'opt', id: opt.label });
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `opt:${opt.label}`);
                  }}
                  onDragOver={(e) => {
                    if (!optMatched && dragState?.side === 'expr') {
                      e.preventDefault();
                      setDropTarget({ side: 'opt', id: opt.label });
                    }
                  }}
                  onDragLeave={() => {
                    if (dropTarget?.id === opt.label) setDropTarget(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropTarget(null);
                    const payload = e.dataTransfer.getData('text/plain');
                    const exprId =
                      dragState?.side === 'expr'
                        ? dragState.id
                        : payload.startsWith('expr:')
                        ? payload.slice(5)
                        : null;
                    setDragState(null);
                    if (exprId && !optMatched) evaluatePair(exprId, opt.label);
                  }}
                  onDragEnd={() => {
                    setDragState(null);
                    setDropTarget(null);
                  }}
                >
                  <span>{opt.meaning}</span>
                  {optMatched && (
                    <span
                      className="pill pill-green"
                      style={{ flexShrink: 0, minWidth: 26, justifyContent: 'center', padding: '2px 7px' }}
                    >
                      {pairNum}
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
