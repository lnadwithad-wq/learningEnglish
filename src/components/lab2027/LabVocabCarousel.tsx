/**
 * LabVocabCarousel.tsx
 *
 * 2027 Lab Stacked-Deck Vocabulary Flip Card:
 *  - Airy pure-white card stacked on tilted pastel olive-sage & sky-blue deck cards
 *  - Click anywhere on the card to flip (interactive buttons stop propagation)
 *  - Front: CEFR + POS pill, Register pill, Bookmark, Counter pill (`1 / 4`), big airy term,
 *    GB & US IPA pills with audio, Topic label, and in-card bottom bar (`‹ Back` | `+ Add to deck` | `✓` | `Next ›`)
 *  - Back: Term + CEFR/POS/Register + Audio + Bookmark, Meaning, Collocations pills,
 *    airy white pill Examples with highlighted target word + Audio, Usage Note box,
 *    Personal Note preview/editor, and bottom bar (`Flip back` | `+ Add note`)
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
        <span className="lab-tag-pill">{listName}</span>
        <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>
          {current.topicLabel}
        </span>
      </div>

      {/* Stacked Deck Stage */}
      <div className="lab-deck-stage">
        {items.length > 2 && <div className="lab-deck-back-2" aria-hidden="true" />}
        {items.length > 1 && <div className="lab-deck-back-1" aria-hidden="true" />}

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
              {/* FRONT TOP ROW */}
              <div className="row-between" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                  <span className="lab-tag-pill">
                    {current.cefr} · {current.pos}
                  </span>
                  <span
                    className="pill"
                    style={{
                      background: '#FAF6F3',
                      border: '1px solid #EFE5DD',
                      color: '#775C56',
                      fontSize: 11.5,
                    }}
                  >
                    {current.register}
                  </span>
                </div>

                <div className="row" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 6, color: isBookmarked ? '#6A4A41' : '#9C8378' }}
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
                  <span className="lab-counter-pill">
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
                  padding: '22px 0 14px',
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

              {/* FRONT BOTTOM BAR (Inside Card) */}
              <div
                className="row-between"
                style={{ gap: 10, paddingTop: 8 }}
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

                <div className="row" style={{ gap: 10 }}>
                  <button
                    type="button"
                    className={`lab-marshmallow-btn ${isSavedToDeck ? 'saved' : ''}`}
                    style={{ padding: '11px 24px', fontSize: 14.5 }}
                    onClick={() => onSaveToDeck?.(current)}
                  >
                    {isSavedToDeck ? <Check size={15} /> : <Plus size={15} />}
                    {isSavedToDeck ? 'Saved to deck' : 'Add to deck'}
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
                </div>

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
                  <div style={{ fontSize: 13, marginTop: 4, color: '#775C56' }}>
                    {current.cefr} · {current.pos} · {current.register}
                  </div>
                </div>

                <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                  <SpeakButton text={current.term} title="Listen to pronunciation" />
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 6, color: isBookmarked ? '#6A4A41' : '#9C8378' }}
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
                <p style={{ fontSize: 16, lineHeight: 1.55, color: '#3F2A26' }}>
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
                      <p style={{ fontSize: 14.5, lineHeight: 1.55, flex: 1, color: '#4A3026' }}>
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
                    <div className="eyebrow" style={{ fontSize: 10, color: '#775C56' }}>
                      Usage note
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.5, color: '#4A3026' }}>
                      {current.usageNote}
                    </div>
                  </div>
                )}

                {existingNote?.content && !editingNote && (
                  <div className="lab-notes-box" style={{ background: '#FAF6F3' }}>
                    <div className="eyebrow" style={{ fontSize: 10, color: '#775C56' }}>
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

              {/* BACK BOTTOM BAR (Inside Card) */}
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
                    style={{ padding: '11px 24px', fontSize: 14.5 }}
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
      </div>
    </div>
  );
}
