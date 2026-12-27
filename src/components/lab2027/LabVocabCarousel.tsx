/**
 * LabVocabCarousel.tsx
 *
 * 2027 Lab Glassy Swipeable Vocabulary Flip-Card Carousel:
 *  - Whisper-soft pure-white main card with glassy peeking left/right neighbor cards
 *  - Supports swipe left/right (touch or drag) to switch cards AND click anywhere to flip
 *  - Front: CEFR · POS pill, Bookmark + Understood check + Counter pill, big airy term,
 *    GB & US IPA pills with audio, and clean bottom bar (`‹ Back` | `+ Add to deck` | `Next ›`)
 *  - Back: Big airy term + CEFR · POS · register + Audio + Bookmark, Meaning, Collocations pills,
 *    airy pill Example rows with highlighted target word + Audio, Usage Note, Personal Note,
 *    and bottom bar (`Flip back` | `+ Add note`)
 */
import React, { useRef, useState } from 'react';
import { Bookmark, Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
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

  // Pointer swipe tracking
  const swipeStartX = useRef<number | null>(null);
  const swipedRef = useRef(false);

  if (items.length === 0) return null;

  const safeIdx = Math.min(index, items.length - 1);
  const current = items[safeIdx];
  const prevItem = safeIdx > 0 ? items[safeIdx - 1] : null;
  const nextItem = safeIdx < items.length - 1 ? items[safeIdx + 1] : null;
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
      if (dx < 0 && nextItem) goTo(safeIdx + 1);
      else if (dx > 0 && prevItem) goTo(safeIdx - 1);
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

  return (
    <div className="lab-carousel-wrap">
      <div className="row" style={{ gap: 10 }}>
        <span className="lab-tag-pill">{listName}</span>
        <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>
          {current.topicLabel}
        </span>
      </div>

      {/* Glassy Swipeable Stage with Peeking Neighbors */}
      <div className="lab-carousel-stage">
        {prevItem && (
          <div
            className="lab-peek-card left"
            onClick={() => goTo(safeIdx - 1)}
            role="button"
            tabIndex={0}
            aria-label={`Previous word: ${prevItem.term}`}
          >
            <div className="row" style={{ gap: 6 }}>
              <span className="lab-tag-pill">{prevItem.cefr}</span>
              <span className="lab-sub-pill">{prevItem.pos}</span>
            </div>
            <div style={{ fontSize: 26, fontWeight: 400, textAlign: 'center', color: '#3F2A26' }}>
              {prevItem.term}
            </div>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {prevItem.ipaUs}
            </span>
          </div>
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
            } else if (e.key === 'ArrowRight' && nextItem) {
              goTo(safeIdx + 1);
            } else if (e.key === 'ArrowLeft' && prevItem) {
              goTo(safeIdx - 1);
            }
          }}
        >
          {!flipped ? (
            <>
              {/* FRONT TOP ROW */}
              <div className="row-between" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="lab-tag-pill">{current.cefr}</span>
                  <span className="lab-sub-pill">{current.pos}</span>
                </div>

                <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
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
                    style={{ color: isBookmarked ? '#6A4A41' : '#9C8378' }}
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
                  <span className="lab-counter-pill" style={{ marginLeft: 4 }}>
                    {safeIdx + 1} / {items.length}
                  </span>
                </div>
              </div>

              {/* FRONT CENTER */}
              <div
                className="stack-md"
                style={{
                  alignItems: 'center',
                  textAlign: 'center',
                  margin: 'auto 0',
                  padding: '20px 0 12px',
                }}
              >
                <div
                  style={{
                    fontSize: current.term.length > 18 ? 34 : 44,
                    fontWeight: 400,
                    letterSpacing: '-0.02em',
                    lineHeight: 1.18,
                    color: '#3F2A26',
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
              </div>

              {/* FRONT BOTTOM BAR (Clean & Symmetrical) */}
              <div
                className="row-between"
                style={{ gap: 10, paddingTop: 6 }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="lab-text-action"
                  disabled={safeIdx === 0}
                  onClick={() => goTo(safeIdx - 1)}
                >
                  <ChevronLeft size={15} />
                  Back
                </button>

                <button
                  type="button"
                  className={`lab-marshmallow-btn ${isSavedToDeck ? 'saved' : ''}`}
                  onClick={() => onSaveToDeck?.(current)}
                >
                  {isSavedToDeck ? <Check size={15} /> : <Plus size={15} />}
                  {isSavedToDeck ? 'Saved to deck' : 'Add to deck'}
                </button>

                <button
                  type="button"
                  className="lab-text-action"
                  disabled={safeIdx >= items.length - 1}
                  onClick={() => goTo(safeIdx + 1)}
                >
                  Next
                  <ChevronRight size={15} />
                </button>
              </div>
            </>
          ) : (
            <>
              {/* BACK HEADER */}
              <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div>
                  <div
                    style={{
                      fontSize: 28,
                      fontWeight: 400,
                      lineHeight: 1.2,
                      color: '#3F2A26',
                      letterSpacing: '-0.015em',
                    }}
                  >
                    {current.term}
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    <span className="lab-tag-pill">{current.cefr}</span>
                    <span className="lab-sub-pill">{current.pos}</span>
                    <span className="lab-sub-pill">{current.register}</span>
                  </div>
                </div>

                <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                  <SpeakButton text={current.term} title="Listen to pronunciation" />
                  <button
                    type="button"
                    className="lab-round-btn"
                    style={{ color: isBookmarked ? '#6A4A41' : '#9C8378' }}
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
                    <Bookmark size={15} fill={isBookmarked ? 'currentColor' : 'none'} />
                  </button>
                </div>
              </div>

              {/* BACK CONTENT */}
              <div className="stack-md" style={{ flex: 1 }}>
                <p style={{ fontSize: 15.5, lineHeight: 1.55, color: '#3F2A26' }}>
                  {current.meaning}
                </p>

                {current.collocations.length > 0 && (
                  <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                    {current.collocations.map((col, ci) => (
                      <span key={ci} className="lab-colloc-pill">
                        {col}
                      </span>
                    ))}
                  </div>
                )}

                <div className="stack-sm">
                  {current.examples.map((ex, ei) => (
                    <div key={ei} className="lab-example-pill">
                      <p style={{ fontSize: 14, lineHeight: 1.55, flex: 1, color: '#4A3026' }}>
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
                    <div className="eyebrow" style={{ fontSize: 10, color: '#8A7369' }}>
                      Usage note
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.5, color: '#4A3026' }}>
                      {current.usageNote}
                    </div>
                  </div>
                )}

                {existingNote?.content && !editingNote && (
                  <div className="lab-notes-box" style={{ background: '#FAF7F5' }}>
                    <div className="eyebrow" style={{ fontSize: 10, color: '#8A7369' }}>
                      My note
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.5, color: '#3F2A26' }}>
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
                        className="lab-marshmallow-btn"
                        style={{ padding: '9px 22px', fontSize: 14 }}
                        onClick={handleSaveNote}
                      >
                        Save note
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* BACK BOTTOM BAR */}
              {!editingNote && (
                <div
                  className="row-between"
                  style={{ gap: 10, paddingTop: 6 }}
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
                    className="lab-marshmallow-btn"
                    onClick={handleOpenNote}
                  >
                    <Plus size={15} />
                    {existingNote?.content ? 'Edit note' : 'Add note'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {nextItem && (
          <div
            className="lab-peek-card right"
            onClick={() => goTo(safeIdx + 1)}
            role="button"
            tabIndex={0}
            aria-label={`Next word: ${nextItem.term}`}
          >
            <div className="row" style={{ gap: 6 }}>
              <span className="lab-tag-pill">{nextItem.cefr}</span>
              <span className="lab-sub-pill">{nextItem.pos}</span>
            </div>
            <div style={{ fontSize: 26, fontWeight: 400, textAlign: 'center', color: '#3F2A26' }}>
              {nextItem.term}
            </div>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {nextItem.ipaUs}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
