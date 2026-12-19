/**
 * ShortTextExercise.tsx
 *
 * Reusable component for:
 *  - Vocabulary retrieval (meaning + context blank + progressive Hint / I don't know / Check)
 *  - Lexical precision gap-fills (validating against accepted_answers & slash variants)
 */
import React, { useMemo, useState } from 'react';
import { Bookmark, Check, HelpCircle, Lightbulb, RotateCcw, X } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import { extractCleanNotes } from '../../data/curriculumLoader';
import type { BookmarkType, MasteryStage } from '../../data/learnerDb';
import { playCorrect, playWrong } from '../../utils/soundEngine';
import { SpeakButton } from '../SpeakButton';

function normalizeAnswer(str: string): string {
  return str
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildAcceptedSet(canonical: string, accepted?: string[]): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const n = normalizeAnswer(s);
    if (n) out.add(n);
  };
  if (accepted && accepted.length > 0) {
    for (const a of accepted) {
      add(a);
      if (a.includes('/')) {
        a.split('/').forEach(add);
      }
    }
  }
  add(canonical);
  if (canonical.includes('/')) {
    canonical.split('/').forEach(add);
  }
  return Array.from(out);
}

interface ShortTextExerciseProps {
  itemId: string;
  kind: 'recall' | 'precision';
  topicId: string;
  unitId?: string;
  contextId?: string; // canonical language ID when linked to a vocabulary sense
  eyebrow: string;
  meaning?: string;
  contextPrompt: string;
  fullExampleSentence?: string;
  maskedHint?: string;
  canonicalAnswer: string;
  acceptedAnswers?: string[];
  explanation?: string;
  bookmarkType?: BookmarkType;
  bookmarkTitle?: string;
  /** When true (in Review), always start blank & unrevealed so Mandy tests herself fresh */
  freshReviewMode?: boolean;
  /** Optional delay (ms) before persisting a passing answer so green confirmation stays visible */
  deferPersistMs?: number;
  lastStatusHint?: string;
  onResult?: (correct: boolean, assisted: boolean) => void;
}

export function ShortTextExercise({
  itemId,
  kind,
  topicId,
  unitId,
  contextId,
  eyebrow,
  meaning,
  contextPrompt,
  fullExampleSentence,
  maskedHint,
  canonicalAnswer,
  acceptedAnswers,
  explanation,
  bookmarkType,
  bookmarkTitle,
  freshReviewMode = false,
  deferPersistMs = 0,
  lastStatusHint,
  onResult,
}: ShortTextExerciseProps) {
  const { snapshot, logAttempt, clearAttempts, markMastery, isSaved, toggleSaved } = useLearner();
  const savedAttempt = snapshot.attempts[itemId];

  const [value, setValue] = useState(() => (freshReviewMode ? '' : savedAttempt?.answer ?? ''));
  const [hintLevel, setHintLevel] = useState(0);
  const [revealed, setRevealed] = useState(() =>
    freshReviewMode ? false : Boolean(savedAttempt && !savedAttempt.answer)
  );
  const [status, setStatus] = useState<'idle' | 'correct' | 'wrong' | 'assisted'>(() => {
    if (freshReviewMode || !savedAttempt) return 'idle';
    if (savedAttempt.correct) return savedAttempt.assisted ? 'assisted' : 'correct';
    return savedAttempt.assisted && !savedAttempt.answer ? 'assisted' : 'wrong';
  });

  const handleReset = async () => {
    await clearAttempts([itemId]);
    setValue('');
    setHintLevel(0);
    setRevealed(false);
    setStatus('idle');
  };

  const saved = bookmarkType && contextId ? isSaved(bookmarkType, contextId) : false;

  const handleCheck = async () => {
    const valid = buildAcceptedSet(canonicalAnswer, acceptedAnswers);
    const given = normalizeAnswer(value);
    const isRight = valid.includes(given);
    const usedAssistance = hintLevel > 0 || revealed;

    setStatus(isRight ? (usedAssistance ? 'assisted' : 'correct') : 'wrong');
    if (isRight) playCorrect();
    else playWrong();

    onResult?.(isRight, usedAssistance);

    const persist = async () => {
      await logAttempt({
        itemId,
        kind,
        topicId,
        unitId,
        correct: isRight,
        assisted: usedAssistance,
        answer: value,
        rating: isRight ? (usedAssistance ? 'close' : 'correct') : 'revisit',
      });

      if (contextId && unitId) {
        const stage: MasteryStage = isRight ? 3 : 2;
        await markMastery({
          contextId,
          topicId,
          unitId,
          target: canonicalAnswer,
          meaning,
          minStage: stage,
          outcome: isRight ? (usedAssistance ? 'assisted' : 'correct') : 'wrong',
        });
      }
    };

    if (isRight && deferPersistMs > 0) {
      window.setTimeout(() => {
        persist();
      }, deferPersistMs);
    } else {
      await persist();
    }
  };

  const handleHint = () => {
    setHintLevel((h) => Math.min(2, h + 1));
  };

  const handleDontKnow = async () => {
    setRevealed(true);
    setStatus('assisted');
    await logAttempt({
      itemId,
      kind,
      topicId,
      unitId,
      correct: false,
      assisted: true,
      answer: '',
      rating: 'revisit',
    });
    if (contextId && unitId) {
      await markMastery({
        contextId,
        topicId,
        unitId,
        target: canonicalAnswer,
        meaning,
        minStage: 2,
        outcome: 'wrong',
      });
    }
    onResult?.(false, true);
  };

  // Display hint text based on hintLevel (derived from canonical masked answer so it matches the blank!)
  const hintText =
    hintLevel === 1
      ? canonicalAnswer
          .split(' ')
          .map((w) => (w.length > 1 ? `${w[0]}${' _'.repeat(w.length - 1)}` : w))
          .join('   ')
      : hintLevel >= 2
      ? canonicalAnswer
      : '';

  // Deduplicated alternate answers excluding the primary canonical answer
  const alternateAnswers = useMemo(() => {
    const canonNorm = normalizeAnswer(canonicalAnswer);
    const seen = new Set<string>([canonNorm]);
    const alts: string[] = [];
    for (const a of acceptedAnswers || []) {
      const trimmed = a.trim();
      const norm = normalizeAnswer(trimmed);
      if (trimmed && !seen.has(norm)) {
        seen.add(norm);
        alts.push(trimmed);
      }
    }
    return alts;
  }, [canonicalAnswer, acceptedAnswers]);

  const cleanExplanationLines = useMemo(() => {
    if (!explanation) return [];
    if (kind === 'precision') return [explanation];
    // For recall, strip standalone register labels like "neutral" or "technical"
    const standaloneReg = /^(neutral|technical|formal|informal|neutral-formal|neutral to analytical|analytical\/formal-leaning|spoken-neutral|neutral conversational)$/i;
    return extractCleanNotes(explanation).filter((line) => !standaloneReg.test(line));
  }, [explanation, kind]);

  return (
    <div
      className={`exercise-box ${
        status === 'correct' ? 'correct' : status === 'wrong' ? 'wrong' : ''
      }`}
    >
      <div className="row-between">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow">{eyebrow}</span>
          {lastStatusHint && <span className="pill pill-peach">{lastStatusHint}</span>}
        </div>
        {bookmarkType && contextId && (
          <button
            type="button"
            className="ghost"
            style={{ padding: '4px 8px' }}
            onClick={() =>
              toggleSaved({
                type: bookmarkType,
                id: contextId,
                title: bookmarkTitle || canonicalAnswer,
                subtitle: meaning || explanation || '',
                topicId,
                unitId,
              })
            }
            title="Save to My Collection"
          >
            <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      {meaning && (
        <div>
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Meaning
          </div>
          <div style={{ fontWeight: 700, fontSize: 16, marginTop: 2 }}>{meaning}</div>
        </div>
      )}

      <div>
        <div className="eyebrow" style={{ fontSize: 10 }}>
          Context
        </div>
        <p style={{ marginTop: 3, fontSize: 15.5 }}>{contextPrompt}</p>
      </div>

      {hintLevel > 0 && !revealed && (
        <div
          className="card-flat"
          style={{
            padding: '8px 12px',
            background: 'var(--ivory)',
            fontFamily: 'ui-monospace, Consolas, monospace',
            fontSize: 13.5,
          }}
        >
          Hint: {hintText}
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value.trim()) handleCheck();
          }}
          placeholder={kind === 'recall' ? 'Type the expression...' : 'Type the missing word or phrase...'}
          style={{ flex: 1, minWidth: 220 }}
        />
      </div>

      <div className="row-between">
        <div className="row">
          <button type="button" onClick={handleHint} disabled={hintLevel >= 2 || revealed}>
            <Lightbulb size={14} />
            {hintLevel === 0 ? 'Hint' : 'Reveal form'}
          </button>
          <button type="button" className="ghost" onClick={handleDontKnow} disabled={revealed}>
            <HelpCircle size={14} />
            I don't know
          </button>
          {(status !== 'idle' || revealed) && (
            <button type="button" className="ghost" onClick={handleReset} title="Clear saved answer">
              <RotateCcw size={14} />
              Reset
            </button>
          )}
        </div>
        <button type="button" className="primary" onClick={handleCheck} disabled={!value.trim()}>
          Check
        </button>
      </div>

      {(status !== 'idle' || revealed) && (
        <div
          className="card-flat stack-sm"
          style={{
            background:
              status === 'correct'
                ? 'var(--green)'
                : status === 'wrong'
                ? 'var(--rose)'
                : 'var(--ivory)',
            padding: '12px 14px',
          }}
        >
          <div className="row-between" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 6 }}>
              {status === 'correct' ? (
                <Check size={16} color="#2A5C30" />
              ) : status === 'wrong' ? (
                <X size={16} color="#9E475B" />
              ) : null}
              <strong>Target: {canonicalAnswer}</strong>
            </div>
            <div className="row" style={{ gap: 4 }}>
              <SpeakButton text={canonicalAnswer} label="Listen" title="Pronounce target expression" />
              {fullExampleSentence && (
                <SpeakButton
                  text={fullExampleSentence}
                  label="Sentence"
                  title="Listen to full example sentence"
                />
              )}
            </div>
          </div>
          {alternateAnswers.length > 0 && (
            <div style={{ fontSize: 12.5 }} className="muted">
              Also accepted: {alternateAnswers.join(', ')}
            </div>
          )}
          {cleanExplanationLines.length > 0 && (
            <div style={{ fontSize: 13.5 }}>
              {cleanExplanationLines.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          )}
          {status === 'assisted' && (
            <div style={{ fontSize: 12 }} className="muted">
              Attempted with assistance
            </div>
          )}
        </div>
      )}
    </div>
  );
}
