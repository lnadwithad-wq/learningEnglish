/**
 * LabVocabCarousel.tsx
 *
 * 2027 Lab Vocabulary Flip-Card Carousel:
 *  - Crisp white centered card with peeking left/right neighbors
 *  - Front: CEFR + POS tag pill, big bold term, GB & US IPA pills with audio, topic footer, Flip
 *  - Back: Term + POS/register + audio, Meaning, Collocations pills, 3 Examples with highlighted target word
 *  - Bottom bar: < | + Save to Deck (syncs to Speaking/Writing New Vocabulary + SR!) | ✓ | >
 */
import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus, RotateCw } from 'lucide-react';
import { SpeakButton } from '../SpeakButton';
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
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedSentence(sentence: string, term: string): React.ReactNode {
  const cleaned = term.trim();
  if (!cleaned) return sentence;
  // Match exact phrase or inflected root (e.g. coalition / coalitions, yield / yielded)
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
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});

  if (items.length === 0) return null;

  const safeIdx = Math.min(index, items.length - 1);
  const current = items[safeIdx];
  const prevItem = safeIdx > 0 ? items[safeIdx - 1] : null;
  const nextItem = safeIdx < items.length - 1 ? items[safeIdx + 1] : null;
  const isChecked = Boolean(checkedIds[current.id]);
  const isSaved = Boolean(savedIds?.has(current.id));

  const goTo = (nextIdx: number) => {
    setIndex(Math.max(0, Math.min(items.length - 1, nextIdx)));
    setFlipped(false);
  };

  return (
    <div className="lab-carousel-wrap">
      <div className="row" style={{ gap: 10 }}>
        <span className="pill" style={{ background: '#FFFFFF', border: '1px solid rgba(62,39,35,0.1)' }}>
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
            <strong style={{ fontSize: 22, textAlign: 'center' }}>{prevItem.term}</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              US {prevItem.ipaUs}
            </span>
          </div>
        )}

        <div className={`lab-flip-card ${flipped ? 'flipped' : ''}`}>
          {!flipped ? (
            <>
              {/* FRONT HEADER */}
              <div className="row-between" style={{ gap: 8 }}>
                <span className="lab-tag-pill">
                  {current.cefr} {current.pos}
                </span>
                <button
                  type="button"
                  className="ghost"
                  style={{ padding: 6 }}
                  onClick={() => setFlipped(true)}
                  title="Flip card"
                  aria-label="Flip card"
                >
                  <RotateCw size={15} />
                </button>
              </div>

              {/* FRONT CENTER */}
              <div
                className="stack-md"
                style={{
                  alignItems: 'center',
                  textAlign: 'center',
                  margin: 'auto 0',
                  cursor: 'pointer',
                }}
                onClick={() => setFlipped(true)}
              >
                <div
                  style={{
                    fontSize: current.term.length > 18 ? 26 : 32,
                    fontWeight: 800,
                    letterSpacing: '-0.02em',
                    lineHeight: 1.2,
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
                  borderTop: '1px solid var(--divider)',
                  paddingTop: 12,
                  fontSize: 12,
                }}
              >
                <span className="muted">{current.topicLabel}</span>
                <button
                  type="button"
                  className="ghost"
                  style={{ padding: '4px 8px', fontSize: 12, color: 'var(--lab-accent-ink)' }}
                  onClick={() => setFlipped(true)}
                >
                  Flip
                  <RotateCw size={12} />
                </button>
              </div>
            </>
          ) : (
            <>
              {/* BACK HEADER */}
              <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.2 }}>
                    {current.term}
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                    {current.pos} — {current.register}
                  </div>
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <SpeakButton text={current.term} title="Listen to pronunciation" />
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 6 }}
                    onClick={() => setFlipped(false)}
                    title="Flip to front"
                    aria-label="Flip to front"
                  >
                    <RotateCw size={14} />
                  </button>
                </div>
              </div>

              {/* BACK CONTENT */}
              <div className="stack-sm" style={{ flex: 1 }}>
                <div>
                  <div className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
                    Meaning
                  </div>
                  <p style={{ fontSize: 14, lineHeight: 1.55, marginTop: 3 }}>{current.meaning}</p>
                </div>

                {current.collocations.length > 0 && (
                  <div>
                    <div
                      className="eyebrow"
                      style={{ fontSize: 10, color: 'var(--lab-accent-ink)', marginBottom: 5 }}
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
                    style={{ fontSize: 10, color: 'var(--lab-accent-ink)', marginBottom: 5 }}
                  >
                    Examples
                  </div>
                  <div className="stack-xs">
                    {current.examples.map((ex, ei) => (
                      <div
                        key={ei}
                        className="row-between"
                        style={{ gap: 8, alignItems: 'flex-start' }}
                      >
                        <p style={{ fontSize: 13.5, lineHeight: 1.55, flex: 1 }}>
                          "{renderHighlightedSentence(ex, current.term)}"
                        </p>
                        <SpeakButton text={ex} title="Listen to example" />
                      </div>
                    ))}
                  </div>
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
            <strong style={{ fontSize: 22, textAlign: 'center' }}>{nextItem.term}</strong>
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
          style={{
            borderRadius: 999,
            padding: '8px 16px',
            background: isSaved ? 'var(--lab-accent-soft)' : '#FFFFFF',
            borderColor: isSaved ? 'var(--lab-accent-border)' : 'rgba(62,39,35,0.12)',
            color: isSaved ? 'var(--lab-accent-ink)' : 'var(--espresso)',
            fontWeight: 600,
          }}
          onClick={() => {
            onSaveToDeck?.(current);
          }}
        >
          {isSaved ? <Check size={14} /> : <Plus size={14} />}
          {isSaved ? 'Saved to Deck' : 'Add to Deck'}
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
