/**
 * ChoiceAndOrdering.tsx
 *
 * Reusable components for MCQ / meaning discrimination (matched strictly by
 * answer text after shuffling, never by letter index!) and sequence ordering.
 */
import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, RotateCcw, X } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import { playCorrect, playWrong } from '../../utils/soundEngine';
import { SpeakButton } from '../SpeakButton';

export interface ChoiceOption {
  value: string;
  label: string;
  explanation?: string;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function ChoiceExercise({
  itemId,
  topicId,
  unitId,
  eyebrow,
  prompt,
  options,
  correctValue,
  note,
  shuffleOptions = true,
  onChecked,
}: {
  itemId?: string;
  topicId?: string;
  unitId?: string;
  eyebrow?: string;
  prompt: string;
  options: ChoiceOption[];
  correctValue: string;
  note?: string;
  shuffleOptions?: boolean;
  onChecked?: (correct: boolean) => void;
}) {
  const { snapshot, logAttempt, clearAttempts } = useLearner();
  const savedAttempt = itemId ? snapshot.attempts[itemId] : undefined;

  const displayOptions = useMemo(
    () => (shuffleOptions ? shuffle(options) : options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itemId || prompt]
  );

  const [selected, setSelected] = useState<string>(() => savedAttempt?.answer ?? '');
  const [checked, setChecked] = useState(() => Boolean(savedAttempt));

  const isCorrect = checked && selected.trim() === correctValue.trim();

  const handleReset = async () => {
    if (itemId) await clearAttempts([itemId]);
    setSelected('');
    setChecked(false);
  };

  const handleCheck = async () => {
    setChecked(true);
    const right = selected.trim() === correctValue.trim();
    if (right) playCorrect();
    else playWrong();
    if (itemId && topicId) {
      await logAttempt({
        itemId,
        kind: 'precision',
        topicId,
        unitId,
        correct: right,
        assisted: false,
        answer: selected,
        rating: right ? 'correct' : 'revisit',
      });
    }
    onChecked?.(right);
  };

  return (
    <div className={`exercise-box ${checked ? (isCorrect ? 'correct' : 'wrong') : ''}`}>
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <p style={{ fontWeight: 700, fontSize: 15.5, lineHeight: 1.5 }}>{prompt}</p>

      <div className="stack-sm">
        {displayOptions.map((opt) => (
          <label
            key={opt.value}
            className="card-flat row"
            style={{
              cursor: 'pointer',
              padding: '10px 14px',
              background:
                selected === opt.value ? 'rgba(62, 39, 35, 0.08)' : 'rgba(255, 255, 255, 0.85)',
            }}
          >
            <input
              type="radio"
              name={itemId || prompt}
              checked={selected === opt.value}
              onChange={() => {
                setSelected(opt.value);
                setChecked(false);
              }}
              style={{ width: 'auto', padding: 0 }}
            />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>

      <div className="row">
        <button
          type="button"
          className="primary"
          onClick={handleCheck}
          disabled={!selected}
        >
          Check answer
        </button>
        {checked && (
          <button type="button" className="ghost" onClick={handleReset}>
            <RotateCcw size={14} />
            Reset
          </button>
        )}
      </div>

      {checked && (
        <div className="card-flat stack-sm" style={{ background: 'var(--ivory)', padding: '12px 14px' }}>
          <div className="row-between" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 6 }}>
              {isCorrect ? <Check size={16} color="#2A5C30" /> : <X size={16} color="#9E475B" />}
              <strong>{isCorrect ? 'Correct' : `Target: ${correctValue}`}</strong>
            </div>
            <SpeakButton text={correctValue} label="Listen" />
          </div>
          {note && <p style={{ fontSize: 13.5, lineHeight: 1.55 }}>{note}</p>}
          {displayOptions.map((opt) =>
            opt.explanation ? (
              <div key={opt.value} style={{ fontSize: 13 }}>
                <strong>{opt.label}:</strong> <span className="muted">{opt.explanation}</span>
              </div>
            ) : null
          )}
        </div>
      )}
    </div>
  );
}

export function OrderingExercise({
  eyebrow,
  prompt,
  items,
  correctOrder,
  onChecked,
}: {
  eyebrow?: string;
  prompt: string;
  items: Array<{ id: string; text: string }>;
  correctOrder: string[];
  onChecked?: (correct: boolean) => void;
}) {
  const [order, setOrder] = useState(items);
  const [checked, setChecked] = useState(false);

  const move = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= order.length) return;
    const copy = [...order];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setOrder(copy);
    setChecked(false);
  };

  const isCorrect = checked && order.every((item, idx) => item.id === correctOrder[idx]);

  return (
    <div className={`exercise-box ${checked ? (isCorrect ? 'correct' : 'wrong') : ''}`}>
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <p style={{ fontWeight: 700, fontSize: 15.5 }}>{prompt}</p>
      <div className="stack-sm">
        {order.map((item, idx) => (
          <div key={item.id} className="card-flat row-between" style={{ padding: '10px 12px' }}>
            <span style={{ fontSize: 14 }}>{item.text}</span>
            <div className="row" style={{ gap: 4 }}>
              <button type="button" className="ghost" onClick={() => move(idx, -1)} disabled={idx === 0}>
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => move(idx, 1)}
                disabled={idx === order.length - 1}
              >
                <ArrowDown size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="primary"
        style={{ justifySelf: 'start' }}
        onClick={() => {
          setChecked(true);
          onChecked?.(order.every((item, idx) => item.id === correctOrder[idx]));
        }}
      >
        Check order
      </button>
    </div>
  );
}
