/**
 * LabMatchingCard.tsx
 *
 * V5 Glass Card for Meaning Matching:
 *  - Left: target phrase / structure pills (quiet white V5 pills, pink selected)
 *  - Right: shuffled meaning cards (click left -> click right to pair)
 *  - Matched pairs turn soft jade; wrong tries flash pink briefly
 */
import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import type { StudyMatchingPair } from '../../utils/speakingStudyPipeline';
import { playCelebration, playCorrect, playPop } from '../../utils/soundEngine';

export function LabMatchingCard({ pairs }: { pairs: StudyMatchingPair[] }) {
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [matchedIds, setMatchedIds] = useState<Record<string, boolean>>({});
  const [wrongPair, setWrongPair] = useState<{ left: string; right: string } | null>(null);

  const shuffledRight = useMemo(() => {
    const arr = [...pairs];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = (i * 5 + 2) % (i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }, [pairs]);

  if (!pairs || pairs.length === 0) return null;

  const matchedCount = Object.values(matchedIds).filter(Boolean).length;
  const allDone = matchedCount === pairs.length;

  const handleRightClick = (rightId: string) => {
    if (!selectedLeft || matchedIds[rightId]) return;
    if (selectedLeft === rightId) {
      const next = { ...matchedIds, [rightId]: true };
      setMatchedIds(next);
      setSelectedLeft(null);
      setWrongPair(null);
      if (Object.values(next).filter(Boolean).length === pairs.length) {
        playCelebration();
      } else {
        playCorrect();
      }
    } else {
      playPop();
      setWrongPair({ left: selectedLeft, right: rightId });
      globalThis.setTimeout(() => setWrongPair(null), 550);
    }
  };

  const handleReset = () => {
    setSelectedLeft(null);
    setMatchedIds({});
    setWrongPair(null);
  };

  return (
    <div className="lab-dnd-card narrow stack-md">
      <div className="row-between">
        <h3 className="lab-dnd-title">Meaning matching</h3>
        <span className="lab-counter-pill">
          {matchedCount} / {pairs.length}
        </span>
      </div>

      <div className="grid-2" style={{ gap: 14, alignItems: 'start' }}>
        {/* Left: target phrases */}
        <div className="stack-xs">
          {pairs.map((p) => {
            const isMatched = Boolean(matchedIds[p.id]);
            const isSel = selectedLeft === p.id;
            const isWrong = wrongPair?.left === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={isMatched}
                className="lab-btn-quiet"
                style={{
                  width: '100%',
                  justifyContent: 'space-between',
                  padding: '11px 16px',
                  borderRadius: 18,
                  background: isMatched
                    ? '#e0f3f1'
                    : isWrong
                    ? '#fdebef'
                    : isSel
                    ? '#fcf0f3'
                    : '#ffffff',
                  borderColor: isMatched
                    ? '#8cc5c0'
                    : isWrong
                    ? '#d93668'
                    : isSel
                    ? '#c32d5b'
                    : '#ebe2e6',
                  color: isMatched ? '#2f6b55' : '#3f2a26',
                  opacity: isMatched ? 0.85 : 1,
                }}
                onClick={() => {
                  if (isMatched) return;
                  setSelectedLeft((prev) => (prev === p.id ? null : p.id));
                }}
              >
                <span>{p.term}</span>
                {isMatched && <Check size={15} />}
              </button>
            );
          })}
        </div>

        {/* Right: shuffled meanings */}
        <div className="stack-xs">
          {shuffledRight.map((p) => {
            const isMatched = Boolean(matchedIds[p.id]);
            const isWrong = wrongPair?.right === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={isMatched}
                className="lab-dnd-row"
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '11px 16px',
                  borderRadius: 18,
                  fontSize: 13.5,
                  lineHeight: 1.45,
                  cursor: isMatched ? 'default' : selectedLeft ? 'pointer' : 'default',
                  background: isMatched ? '#e0f3f1' : isWrong ? '#fdebef' : '#ffffff',
                  borderColor: isMatched
                    ? '#8cc5c0'
                    : isWrong
                    ? '#d93668'
                    : selectedLeft
                    ? '#d5a7b2'
                    : '#f1eaed',
                  color: isMatched ? '#2f6b55' : '#3f2a26',
                  opacity: isMatched ? 0.85 : 1,
                }}
                onClick={() => handleRightClick(p.id)}
              >
                {p.meaning}
              </button>
            );
          })}
        </div>
      </div>

      <div className="row-between" style={{ paddingTop: 4 }}>
        <button type="button" className="lab-text-action" onClick={handleReset}>
          Reset
        </button>
        {allDone && <span className="lab-tag-jade">All matched!</span>}
      </div>
    </div>
  );
}
