/**
 * LabDragDropCard.tsx
 *
 * 2027 Lab Dashed-Border Drag-and-Drop Exercise Card:
 *  - Clean white card with lettered phrase tiles (A., B., C., ...) locked as indivisible units
 *  - Dashed `------` drop slots colored in blush-pink (Speaking) or sage-green (Writing)
 *  - Supports BOTH native HTML5 Drag-and-Drop AND tap-tile -> tap-slot placement
 *  - Clicking a filled slot returns its tile cleanly back to the bank
 */
import React, { useMemo, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { playCelebration, playCorrect, playPop } from '../../utils/soundEngine';

export interface LabDragDropBlank {
  slotId: string;
  answer: string;
}

export interface LabDragDropSentence {
  id: string;
  /** Segments split around blanks; length === blanks.length + 1 */
  segments: string[];
  blanks: LabDragDropBlank[];
}

export interface LabDragDropExerciseData {
  title: string;
  subtitle: string;
  tiles: string[];
  sentences: LabDragDropSentence[];
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

export function LabDragDropCard({ data }: { data: LabDragDropExerciseData }) {
  // Map slotId -> tileIndex
  const [placed, setPlaced] = useState<Record<string, number>>({});
  const [selectedTileIdx, setSelectedTileIdx] = useState<number | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  const usedTileIndices = useMemo(() => new Set(Object.values(placed)), [placed]);

  const allSlots = useMemo(
    () => data.sentences.flatMap((s) => s.blanks),
    [data.sentences]
  );

  const assignTileToSlot = (slotId: string, tileIdx: number) => {
    setChecked(false);
    setPlaced((prev) => {
      const next = { ...prev };
      // If this tile was already placed in another slot, free that slot first
      for (const [k, v] of Object.entries(next)) {
        if (v === tileIdx) delete next[k];
      }
      next[slotId] = tileIdx;
      return next;
    });
    setSelectedTileIdx(null);
    playPop();
  };

  const handleSlotClick = (slotId: string) => {
    if (selectedTileIdx !== null) {
      assignTileToSlot(slotId, selectedTileIdx);
      return;
    }
    // Clicking a filled slot removes it back to bank
    if (placed[slotId] !== undefined) {
      setChecked(false);
      setPlaced((prev) => {
        const next = { ...prev };
        delete next[slotId];
        return next;
      });
      playPop();
    }
  };

  const handleCheck = () => {
    setChecked(true);
    let right = 0;
    for (const b of allSlots) {
      const idx = placed[b.slotId];
      if (idx !== undefined && data.tiles[idx]?.toLowerCase() === b.answer.toLowerCase()) {
        right++;
      }
    }
    if (right === allSlots.length) playCelebration();
    else if (right > 0) playCorrect();
  };

  const handleReset = () => {
    setPlaced({});
    setSelectedTileIdx(null);
    setChecked(false);
  };

  const filledCount = Object.keys(placed).length;
  const correctCount = checked
    ? allSlots.filter((b) => {
        const idx = placed[b.slotId];
        return idx !== undefined && data.tiles[idx]?.toLowerCase() === b.answer.toLowerCase();
      }).length
    : 0;

  return (
    <div className="lab-dnd-card stack-md">
      <div className="row-between" style={{ gap: 10 }}>
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 700 }}>{data.title}</h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            {data.subtitle}
          </p>
        </div>
        <button
          type="button"
          className="ghost"
          style={{ padding: 6 }}
          onClick={handleReset}
          title="Reset"
          aria-label="Reset drag and drop"
        >
          <RotateCcw size={15} />
        </button>
      </div>

      {/* Phrase-safe Tile Bank */}
      <div className="lab-dnd-bank" role="list" aria-label="Word and phrase bank">
        {data.tiles.map((tile, idx) => {
          const isUsed = usedTileIndices.has(idx);
          const isSelected = selectedTileIdx === idx;
          return (
            <button
              key={`${tile}-${idx}`}
              type="button"
              draggable={!isUsed}
              disabled={isUsed}
              className={`lab-dnd-tile ${isUsed ? 'used' : ''} ${isSelected ? 'selected' : ''}`}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', String(idx));
                setSelectedTileIdx(idx);
              }}
              onClick={() => {
                if (isUsed) return;
                setSelectedTileIdx((prev) => (prev === idx ? null : idx));
              }}
            >
              <span style={{ opacity: 0.55, fontSize: 12 }}>{LETTERS[idx] ?? idx + 1}.</span>
              <span>{tile}</span>
            </button>
          );
        })}
      </div>

      {/* Numbered Sentence Rows with Dashed Drop Slots */}
      <div className="stack-sm">
        {data.sentences.map((sent, sIdx) => (
          <div key={sent.id} className="lab-dnd-row">
            <span className="muted" style={{ fontWeight: 700, marginRight: 8 }}>
              {sIdx + 1}.
            </span>
            {sent.segments.map((seg, segIdx) => {
              const blank = sent.blanks[segIdx];
              const tileIdx = blank ? placed[blank.slotId] : undefined;
              const placedText = tileIdx !== undefined ? data.tiles[tileIdx] : '';
              const isRight =
                checked &&
                blank &&
                placedText.toLowerCase() === blank.answer.toLowerCase();
              const isWrong = checked && blank && !isRight;

              return (
                <React.Fragment key={segIdx}>
                  <span>{seg}</span>
                  {blank && (
                    <button
                      type="button"
                      className={`lab-dnd-slot ${placedText ? 'filled' : ''} ${
                        dragOverSlot === blank.slotId ? 'drag-over' : ''
                      } ${isRight ? 'correct' : ''} ${isWrong ? 'wrong' : ''}`}
                      onClick={() => handleSlotClick(blank.slotId)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverSlot(blank.slotId);
                      }}
                      onDragLeave={() => setDragOverSlot(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverSlot(null);
                        const raw = e.dataTransfer.getData('text/plain');
                        const parsed = Number(raw);
                        if (!Number.isNaN(parsed) && data.tiles[parsed] !== undefined) {
                          assignTileToSlot(blank.slotId, parsed);
                        }
                      }}
                      title={
                        placedText
                          ? 'Click to remove tile'
                          : 'Drag a tile here or click a tile above first'
                      }
                    >
                      {placedText || '\u00A0'}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        ))}
      </div>

      <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="primary"
          style={{
            background: 'var(--lab-accent)',
            borderColor: 'var(--lab-accent)',
            borderRadius: 999,
            padding: '9px 18px',
          }}
          disabled={filledCount === 0}
          onClick={handleCheck}
        >
          <Check size={15} />
          Check
        </button>

        {checked && (
          <span
            className={`pill ${correctCount === allSlots.length ? 'pill-green' : 'pill-rose'}`}
            style={{ fontSize: 12.5, fontWeight: 700 }}
          >
            {correctCount} / {allSlots.length} correct
          </span>
        )}
      </div>
    </div>
  );
}
