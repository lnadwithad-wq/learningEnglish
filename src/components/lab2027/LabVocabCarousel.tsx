/**
 * LabVocabCarousel.tsx
 *
 * 2027 Lab Vocabulary Flip-Card Carousel (Warm Cozy Brown System):
 *  - Spacious tactile warm-cream card matching the Mic Drill & Drag-Drop proportions
 *  - Click anywhere on the card to flip (no clunky Flip button!)
 *  - Restores past card goodies: Bookmark to Collection, Personal Note editor, Usage & Register notes,
 *    GB & US IPA pills with audio, Collocations, and 3 highlighted Examples with audio
 *  - Bottom bar: < | + Add to Deck | Mark understood | >
 */
import React, { useState } from 'react';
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
        <span
          className="pill"
          style={{
            background: '#FFF8F2',
            border: '1px solid #D8C0AC',
            color: '#4A3026',
          }}
        >
          {listName}
        </span>
        <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>
          {safeIdx + 1} / {items.length}
        </span>
      </div>

      <div className="lab-carousel-stage">
        {prevItem && (
          <div
            className="lab-peek-card left"
            onClick={() => goTo(safeIdx - 1)}
            role="button"
            tabIndex={0}
            aria-label={`Previous word: ${prevItem.term}`}
          >
            <span className="lab-tag-pill">{prevItem.cefr}</span>
            <strong style={{ fontSize: 20, textAlign: 'center', color: '#4A3026' }}>
              {prevItem.term}
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              US {prevItem.ipaUs}
            </span>
          </div>
        )}

        <div
          className={`lab-flip-card ${flipped ? 'flipped' : ''}`}
          onClick={() => {
            if (!editingNote) setFlipped((f) => !f);
          }}
          role="button"
          tabIndex={0}
          aria-label={flipped ? 'Click anywhere to flip to front' : 'Click anywhere to flip card'}
          onKeyDown={(e) => {
            if (editingNote) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setFlipped((f) => !f);
            }
          }}
        >
          {!flipped ? (
            <>
              {/* FRONT HEADER */}
              <div className="row-between" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="lab-tag-pill">
                    {current.cefr} · {current.pos}
                  </span>
                  <span
                    className="pill"
                    style={{
                      background: '#F8F4E8',
                      border: '1px solid #EBDCCB',
                      color: '#6A4A41',
                      fontSize: 11,
                    }}
                  >
                    {current.register}
                  </span>
                </div>

                <button
                  type="button"
                  className="ghost"
                  style={{ padding: 6, color: isBookmarked ? '#6A4A41' : '#775C56' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSaved({
                      type: 'vocabulary',
                      id: current.id,
                      title: current.term,
                      subtitle: current.meaning,
                    });
                  }}
                  title={isBookmarked ? 'Remove from Collection' : 'Save to Collection'}
                  aria-label="Bookmark word"
                >
                  <Bookmark size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
                </button>
              </div>

              {/* FRONT CENTER */}
              <div
                className="stack-md"
                style={{
                  alignItems: 'center',
                  textAlign: 'center',
                  margin: 'auto 0',
                  padding: '18px 0',
                }}
              >
                <div
                  style={{
                    fontSize: current.term.length > 18 ? 28 : 34,
                    fontWeight: 800,
                    letterSpacing: '-0.02em',
                    lineHeight: 1.2,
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

              {/* FRONT FOOTER */}
              <div
                className="row-between"
                style={{
                  borderTop: '1px solid #EBDCCB',
                  paddingTop: 12,
                  fontSize: 12.5,
                }}
              >
                <span style={{ color: '#775C56', fontWeight: 600 }}>{current.topicLabel}</span>
                <span style={{ color: '#9C8378', fontSize: 12 }}>Click anywhere to flip</span>
              </div>
            </>
          ) : (
            <>
              {/* BACK HEADER */}
              <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontSize: 21, fontWeight: 800, lineHeight: 1.2, color: '#3F2A26' }}>
                    {current.term}
                  </div>
                  <div style={{ fontSize: 12.5, marginTop: 4, color: '#775C56' }}>
                    {current.cefr} · {current.pos} · {current.register}
                  </div>
                </div>
                <div
                  className="row"
                  style={{ gap: 4 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <SpeakButton text={current.term} title="Listen to pronunciation" />
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 6, color: isBookmarked ? '#6A4A41' : '#775C56' }}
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
                    <Bookmark size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
                  </button>
                </div>
              </div>

              {/* BACK CONTENT */}
              <div className="stack-md" style={{ flex: 1 }}>
                <div>
                  <div className="eyebrow" style={{ fontSize: 10.5, color: '#6A4A41' }}>
                    Meaning
                  </div>
                  <p style={{ fontSize: 14.5, lineHeight: 1.55, marginTop: 4, color: '#3F2A26' }}>
                    {current.meaning}
                  </p>
                </div>

                {current.collocations.length > 0 && (
                  <div>
                    <div
                      className="eyebrow"
                      style={{ fontSize: 10.5, color: '#6A4A41', marginBottom: 6 }}
                    >
                      Collocations
                    </div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {current.collocations.map((col, ci) => (
                        <span key={ci} className="lab-colloc-pill">
                          {col}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div
                    className="eyebrow"
                    style={{ fontSize: 10.5, color: '#6A4A41', marginBottom: 6 }}
                  >
                    Examples
                  </div>
                  <div className="stack-xs">
                    {current.examples.map((ex, ei) => (
                      <div
                        key={ei}
                        className="row-between"
                        style={{
                          gap: 8,
                          alignItems: 'flex-start',
                          padding: '9px 14px',
                          borderRadius: 16,
                          background: 'rgba(255, 255, 255, 0.78)',
                          border: '1px solid #EBDCCB',
                        }}
                      >
                        <p style={{ fontSize: 13.5, lineHeight: 1.55, flex: 1, color: '#4A3026' }}>
                          "{renderHighlightedSentence(ex, current.term)}"
                        </p>
                        <div onClick={(e) => e.stopPropagation()}>
                          <SpeakButton text={ex} title="Listen to example" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {current.usageNote && (
                  <div className="lab-notes-box">
                    <div className="eyebrow" style={{ fontSize: 10, color: '#6A4A41' }}>
                      Usage note
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.5, color: '#4A3026' }}>
                      {current.usageNote}
                    </div>
                  </div>
                )}

                {/* Personal Note Area (restored from original card goodies) */}
                <div
                  style={{
                    borderTop: '1px solid #EBDCCB',
                    paddingTop: 12,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {editingNote ? (
                    <div className="stack-xs">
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
                          className="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingNote(false);
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="lab-brown-btn"
                          onClick={handleSaveNote}
                        >
                          Save note
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="row-between" style={{ gap: 10, alignItems: 'center' }}>
                      <div style={{ fontSize: 13, lineHeight: 1.45, flex: 1 }}>
                        {existingNote?.content ? (
                          <>
                            <span
                              className="eyebrow"
                              style={{ fontSize: 10, color: '#6A4A41', marginRight: 7 }}
                            >
                              My note
                            </span>
                            <span style={{ color: '#4A3026' }}>{existingNote.content}</span>
                          </>
                        ) : (
                          <span style={{ color: '#9C8378', fontSize: 12.5 }}>
                            Click anywhere above to flip back
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="lab-brown-btn"
                        style={{ padding: '6px 13px', fontSize: 12.5 }}
                        onClick={handleOpenNote}
                      >
                        {existingNote?.content ? 'Edit note' : '+ Add note'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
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
            <span className="lab-tag-pill">{nextItem.cefr}</span>
            <strong style={{ fontSize: 20, textAlign: 'center', color: '#4A3026' }}>
              {nextItem.term}
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              US {nextItem.ipaUs}
            </span>
          </div>
        )}
      </div>

      {/* BOTTOM CAROUSEL CONTROLS */}
      <div className="lab-carousel-controls">
        <button
          type="button"
          className="lab-round-btn"
          disabled={safeIdx === 0}
          onClick={() => goTo(safeIdx - 1)}
          aria-label="Previous card"
        >
          <ChevronLeft size={16} />
        </button>

        <button
          type="button"
          className={isSavedToDeck ? 'pill' : 'lab-brown-btn'}
          style={
            isSavedToDeck
              ? {
                  borderRadius: 999,
                  padding: '8px 16px',
                  background: '#E8EFE4',
                  border: '1px solid #9DBBA6',
                  color: '#4F7A65',
                  fontWeight: 700,
                }
              : {
                  borderRadius: 999,
                  padding: '8px 18px',
                }
          }
          onClick={() => {
            onSaveToDeck?.(current);
          }}
        >
          {isSavedToDeck ? <Check size={14} /> : <Plus size={14} />}
          {isSavedToDeck ? 'Saved to Deck' : 'Add to Deck'}
        </button>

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
          <Check size={15} />
        </button>

        <button
          type="button"
          className="lab-round-btn"
          disabled={safeIdx >= items.length - 1}
          onClick={() => goTo(safeIdx + 1)}
          aria-label="Next card"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
