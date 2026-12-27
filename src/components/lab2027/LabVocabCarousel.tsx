/**
 * LabVocabCarousel.tsx
 *
 * 2027 Lab Horizontal White Flashcard Deck (Version 5 Spec):
 *  - Almost-white front card with faint pink, sage & pale-blue corners
 *  - Horizontal waiting side cards tilted ±7deg (#f6fafd->#fbf5f7 left, #fcf5f7->#f5f9f6 right)
 *  - No heading or tabs above the card; hairline footer (#f1eaed) on front & back:
 *      Left: deck name (bold #2f6b55) | Right: topic (#775c56)
 *  - Flat tags: jade = CEFR level & vocab highlights, pink = collocations, neutral = POS & register
 *  - Click anywhere to flip + pointer/keyboard swipe left/right
 *  - Below deck: Quiet `← Previous` | `1 of N` | Quiet `Next →` + `+ Add to deck`
 */
import React, { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, Check, Plus } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import { SpeakButton } from '../SpeakButton';
import { NoteEditor } from '../NoteEditor';
import { playCorrect, playPop } from '../../utils/soundEngine';

export interface LabVocabCardItem {
  id: string;
  term: string;
  cefr: string;
  pos: string;
  register: string;
  ipaUk: string;
  ipaUs: string;
  meaning: string;
  collocations: string[];
  examples: string[];
  topicLabel: string;
  usageNote?: string;
  bestContexts?: string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedSentence(sentence: string, term: string): React.ReactNode {
  const cleaned = term.trim();
  if (!cleaned) return sentence;
  const words = cleaned.split(/\s+/);
  const pattern =
    words.length === 1
      ? new RegExp(`(\\b${escapeRegExp(cleaned)}[a-z]*\\b)`, 'gi')
      : new RegExp(`(${escapeRegExp(cleaned)})`, 'gi');
  const parts = sentence.split(pattern);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <span key={idx} className="lab-highlight-word">
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

interface LabVocabCarouselProps {
  listName: string;
  items: LabVocabCardItem[];
  savedIds?: Set<string>;
  onSaveToDeck?: (item: LabVocabCardItem) => void;
}

export function LabVocabCarousel({
  listName,
  items,
  savedIds,
  onSaveToDeck,
}: LabVocabCarouselProps) {
  const { snapshot, isSaved, toggleSaved, upsertNote, showToast } = useLearner();
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');

  const swipeStartX = useRef<number | null>(null);
  const swipedRef = useRef(false);

  if (items.length === 0) return null;

  const safeIdx = Math.min(index, items.length - 1);
  const current = items[safeIdx];
  const hasPrev = safeIdx > 0;
  const hasNext = safeIdx < items.length - 1;
  const isChecked = Boolean(checkedIds[current.id]);
  const isSavedToDeck = Boolean(savedIds?.has(current.id));
  const isBookmarked = isSaved('vocabulary', current.id);
  const existingNote = snapshot.notes.find((n) => n.id === `vocab:${current.id}`);

  const goTo = (nextIdx: number) => {
    setIndex(Math.max(0, Math.min(items.length - 1, nextIdx)));
    setFlipped(false);
    setEditingNote(false);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (editingNote) return;
    swipeStartX.current = e.clientX;
    swipedRef.current = false;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (editingNote || swipeStartX.current === null) return;
    const dx = e.clientX - swipeStartX.current;
    swipeStartX.current = null;
    if (Math.abs(dx) > 55) {
      swipedRef.current = true;
      if (dx < 0 && hasNext) goTo(safeIdx + 1);
      else if (dx > 0 && hasPrev) goTo(safeIdx - 1);
    }
  };

  const handleCardClick = () => {
    if (editingNote) return;
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    setFlipped((f) => !f);
  };

  const handleOpenNote = (e: React.MouseEvent) => {
    e.stopPropagation();
    setNoteDraft(existingNote?.content ?? '');
    setEditingNote(true);
  };

  const handleSaveNote = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await upsertNote({
      id: `vocab:${current.id}`,
      scope: 'vocabulary',
      refId: current.id,
      title: current.term,
      content: noteDraft.trim(),
    });
    setEditingNote(false);
    playCorrect();
    showToast('Personal note saved');
  };

  const footer = (
    <div className="lab-card-footer">
      <span className="lab-card-footer-deck">{listName}</span>
      <span className="lab-card-footer-topic">{current.topicLabel}</span>
    </div>
  );

  return (
    <div className="lab-carousel-wrap">
      {/* Horizontal White Deck Stage (±7° Waiting Cards) */}
      <div className="lab-deck-stage">
        {hasPrev && (
          <div
            className="lab-deck-wait-left"
            onClick={() => goTo(safeIdx - 1)}
            role="button"
            tabIndex={0}
            aria-label="Previous card"
          />
        )}
        {hasNext && (
          <div
            className="lab-deck-wait-right"
            onClick={() => goTo(safeIdx + 1)}
            role="button"
            tabIndex={0}
            aria-label="Next card"
          />
        )}

        <div
          className={`lab-flip-card ${flipped ? 'flipped' : ''}`}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onClick={handleCardClick}
          role="button"
          tabIndex={0}
          aria-label={flipped ? 'Click anywhere to flip to front' : 'Click anywhere to flip card'}
          onKeyDown={(e) => {
            if (editingNote) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setFlipped((f) => !f);
            } else if (e.key === 'ArrowRight' && hasNext) {
              goTo(safeIdx + 1);
            } else if (e.key === 'ArrowLeft' && hasPrev) {
              goTo(safeIdx - 1);
            }
          }}
        >
          {!flipped ? (
            <>
              {/* Subtle top-right quick actions (Mark understood + Bookmark) */}
              <div
                className="row"
                style={{ justifyContent: 'flex-end', gap: 6 }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className={`lab-round-btn ${isChecked ? 'checked' : ''}`}
                  onClick={() => {
                    const nextVal = !isChecked;
                    setCheckedIds((prev) => ({ ...prev, [current.id]: nextVal }));
                    if (nextVal) playCorrect();
                    else playPop();
                  }}
                  title={isChecked ? 'Marked understood' : 'Mark understood'}
                  aria-label="Mark understood"
                >
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  className="lab-round-btn"
                  style={{
                    background: isBookmarked ? '#fcf0f3' : '#f7f3f1',
                    color: isBookmarked ? '#9c2d50' : '#775c56',
                  }}
                  onClick={() =>
                    toggleSaved({
                      type: 'vocabulary',
                      id: current.id,
                      title: current.term,
                      subtitle: current.meaning,
                    })
                  }
                  title={isBookmarked ? 'Remove from Collection' : 'Save to Collection'}
                  aria-label="Bookmark word"
                >
                  <Bookmark size={14} fill={isBookmarked ? 'currentColor' : 'none'} />
                </button>
              </div>

              {/* FRONT CENTER (Centered two bubbles, bold word, flat IPA tags, secondary button) */}
              <div
                className="stack-md"
                style={{
                  alignItems: 'center',
                  textAlign: 'center',
                  margin: 'auto 0',
                  padding: '8px 0 12px',
                }}
              >
                <div className="row" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                  <span className="lab-tag-pill">{current.cefr}</span>
                  <span className="lab-tag-neutral">{current.pos}</span>
                </div>

                <div
                  style={{
                    fontSize: current.term.length > 18 ? 32 : 42,
                    fontWeight: 700,
                    letterSpacing: '-0.02em',
                    lineHeight: 1.18,
                    color: '#3f2a26',
                  }}
                >
                  {current.term}
                </div>

                <div
                  className="row"
                  style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="lab-ipa-pill">
                    <span className="lab-ipa-region">GB</span>
                    <span>{current.ipaUk}</span>
                    <SpeakButton text={current.term} title="Listen" />
                  </span>
                  <span className="lab-ipa-pill">
                    <span className="lab-ipa-region">US</span>
                    <span>{current.ipaUs}</span>
                    <SpeakButton text={current.term} title="Listen" />
                  </span>
                </div>

                <div style={{ paddingTop: 6 }} onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className={`lab-marshmallow-btn ${isSavedToDeck ? 'saved' : ''}`}
                    onClick={() => onSaveToDeck?.(current)}
                  >
                    {isSavedToDeck ? <Check size={16} /> : <Plus size={16} />}
                    {isSavedToDeck ? 'Saved to deck' : 'Add to deck'}
                  </button>
                </div>
              </div>

              {footer}
            </>
          ) : (
            <>
              {/* BACK HEADER */}
              <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div className="stack-xs">
                  <div
                    style={{
                      fontSize: 28,
                      fontWeight: 700,
                      lineHeight: 1.2,
                      color: '#3f2a26',
                      letterSpacing: '-0.015em',
                    }}
                  >
                    {current.term}
                  </div>
                  <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                    <span className="lab-tag-pill">{current.cefr}</span>
                    <span className="lab-tag-neutral">{current.pos}</span>
                    <span className="lab-tag-neutral">{current.register}</span>
                  </div>
                </div>

                <div className="row" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
                  <SpeakButton text={current.term} title="Listen to pronunciation" />
                  <button
                    type="button"
                    className="lab-round-btn"
                    style={{
                      background: isBookmarked ? '#fcf0f3' : '#f7f3f1',
                      color: isBookmarked ? '#9c2d50' : '#775c56',
                    }}
                    onClick={() =>
                      toggleSaved({
                        type: 'vocabulary',
                        id: current.id,
                        title: current.term,
                        subtitle: current.meaning,
                      })
                    }
                    title={isBookmarked ? 'Remove from Collection' : 'Save to Collection'}
                    aria-label="Bookmark word"
                  >
                    <Bookmark size={14} fill={isBookmarked ? 'currentColor' : 'none'} />
                  </button>
                </div>
              </div>

              {/* BACK CONTENT */}
              <div className="stack-md" style={{ flex: 1 }}>
                <p style={{ fontSize: 15.5, lineHeight: 1.55, color: '#3f2a26' }}>
                  {current.meaning}
                </p>

                {current.collocations.length > 0 && (
                  <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                    {current.collocations.map((col, ci) => (
                      <span key={ci} className="lab-tag-pink">
                        {col}
                      </span>
                    ))}
                  </div>
                )}

                {current.bestContexts && current.bestContexts.length > 0 && (
                  <div className="stack-xs">
                    <div className="eyebrow" style={{ fontSize: 10, color: '#775c56' }}>
                      Best contexts
                    </div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {current.bestContexts.map((ctx, ci) => (
                        <span key={ci} className="lab-tag-neutral">
                          {ctx}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="stack-sm">
                  {current.examples.map((ex, ei) => (
                    <div key={ei} className="lab-example-pill">
                      <p style={{ fontSize: 14, lineHeight: 1.6, flex: 1, color: '#3f2a26' }}>
                        {renderHighlightedSentence(ex, current.term)}
                      </p>
                      <div onClick={(e) => e.stopPropagation()}>
                        <SpeakButton text={ex} title="Listen to example" />
                      </div>
                    </div>
                  ))}
                </div>

                {current.usageNote && (
                  <div className="lab-notes-box">
                    <div className="eyebrow" style={{ fontSize: 10, color: '#7a6757' }}>
                      Usage note
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.5, color: '#4a3426' }}>
                      {current.usageNote}
                    </div>
                  </div>
                )}

                {existingNote?.content && !editingNote && (
                  <div className="lab-notes-box" style={{ background: '#f7f3f1', borderColor: '#ece4e0' }}>
                    <div className="eyebrow" style={{ fontSize: 10, color: '#775c56' }}>
                      My note
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.5, color: '#3f2a26' }}>
                      {existingNote.content}
                    </div>
                  </div>
                )}

                {editingNote && (
                  <div className="stack-xs" onClick={(e) => e.stopPropagation()}>
                    <NoteEditor
                      value={noteDraft}
                      onChange={setNoteDraft}
                      placeholder="Write your personal note, nuance, or memory cue..."
                      rows={2}
                      autoFocus
                    />
                    <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="lab-text-action"
                        onClick={() => setEditingNote(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="lab-btn brown sm"
                        onClick={handleSaveNote}
                      >
                        Save note
                      </button>
                    </div>
                  </div>
                )}

                {/* BACK ACTION ROW */}
                {!editingNote && (
                  <div
                    className="row-between"
                    style={{ gap: 10, paddingTop: 4 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="lab-text-action"
                      onClick={() => setFlipped(false)}
                    >
                      Flip back
                    </button>

                    <button
                      type="button"
                      className="lab-marshmallow-btn sm"
                      onClick={handleOpenNote}
                    >
                      <Plus size={15} />
                      {existingNote?.content ? 'Edit note' : 'Add note'}
                    </button>
                  </div>
                )}
              </div>

              {footer}
            </>
          )}
        </div>
      </div>

      {/* BELOW-DECK QUIET NAVIGATION BAR (matches Image 13) */}
      <div className="row" style={{ gap: 16, justifyContent: 'center' }}>
        <button
          type="button"
          className="lab-btn-quiet"
          disabled={!hasPrev}
          onClick={() => goTo(safeIdx - 1)}
        >
          <ArrowLeft size={14} />
          Previous
        </button>

        <span style={{ fontSize: 14, fontWeight: 700, color: '#3f2a26', minWidth: 52, textAlign: 'center' }}>
          {safeIdx + 1} of {items.length}
        </span>

        <button
          type="button"
          className="lab-btn-quiet"
          disabled={!hasNext}
          onClick={() => goTo(safeIdx + 1)}
        >
          Next
          <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}
