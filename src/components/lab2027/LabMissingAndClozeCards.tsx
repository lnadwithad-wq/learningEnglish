/**
 * LabMissingAndClozeCards.tsx
 *
 * Interactive 2027 white + pink/green dashed exercise cards for Track A Guide 5:
 *  - LabMissingWordCard (Stage 4: Speak/Write Missing Word with meaning & letter hints)
 *  - LabGrammarClozeCard (Stage 5: Unambiguous Grammar & Form Cloze)
 *  - LabContextTransferCard (Stage 9: Context Transfer Scenarios)
 *  - buildDragDropFromPack: transforms Guide 5 `drag_and_drop` into LabDragDropCard data
 */
import React, { useState } from 'react';
import { Check, Lightbulb, RotateCcw } from 'lucide-react';
import type { JsSafeExercisePack } from '../../utils/studioPipeline2027';
import type { LabDragDropExerciseData } from './LabDragDropCard';
import { DictateButton } from '../DictateButton';
import { SpeakButton } from '../SpeakButton';
import { playCelebration, playCorrect } from '../../utils/soundEngine';

function normAns(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts Guide 5 `drag_and_drop` output into our Phase 1 dashed `LabDragDropCard` format,
 * locking each `locked_target_phrases` item as a dashed `------` drop slot!
 */
export function buildDragDropFromPack(pack: JsSafeExercisePack): LabDragDropExerciseData | null {
  const tiles: string[] = [];
  const sentences: LabDragDropExerciseData['sentences'] = [];

  for (const row of pack.drag_and_drop || []) {
    const locked = (row.locked_target_phrases || []).filter((p) => p.trim().length > 0);
    if (locked.length === 0) continue;

    // Locate non-overlapping occurrences of locked phrases inside source_sentence
    const src = row.source_sentence;
    const lowerSrc = src.toLowerCase();
    const matches: Array<{ start: number; end: number; exact: string }> = [];

    for (const phrase of locked) {
      const idx = lowerSrc.indexOf(phrase.toLowerCase());
      if (idx === -1) continue;
      const end = idx + phrase.length;
      const overlaps = matches.some((m) => idx < m.end && end > m.start);
      if (!overlaps) {
        matches.push({ start: idx, end, exact: src.slice(idx, end) });
      }
    }

    if (matches.length === 0) continue;
    matches.sort((a, b) => a.start - b.start);

    const segments: string[] = [];
    const blanks: Array<{ slotId: string; answer: string }> = [];
    let cursor = 0;

    matches.forEach((m, bIdx) => {
      segments.push(src.slice(cursor, m.start));
      blanks.push({ slotId: `${row.id}-b${bIdx}`, answer: m.exact });
      tiles.push(m.exact);
      cursor = m.end;
    });
    segments.push(src.slice(cursor));

    sentences.push({ id: row.id, segments, blanks });
  }

  if (sentences.length === 0 || tiles.length === 0) return null;

  // Deterministic Fisher-Yates shuffle of tiles so they aren't in sentence order
  const shuffled = [...tiles];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = (i * 7 + 3) % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return {
    title: 'Stage 3 — Phrase-Safe Drag & Drop',
    subtitle: 'Drag each locked target phrase into its dashed slot, or click a tile then click a slot.',
    tiles: shuffled,
    sentences,
  };
}

/* =========================================================
   STAGE 4: SPEAK / WRITE MISSING WORD CARD
   ========================================================= */
export function LabMissingWordCard({
  items,
}: {
  items: JsSafeExercisePack['missing_word'];
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [showLetterHint, setShowLetterHint] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  if (!items || items.length === 0) return null;

  const checkOne = (item: JsSafeExercisePack['missing_word'][number]) => {
    const userVal = normAns(answers[item.id] || '');
    const accepted = [item.target_answer, ...(item.accepted_variants || [])].map(normAns);
    const ok = accepted.includes(userVal);
    setChecked((prev) => ({ ...prev, [item.id]: true }));
    if (ok) playCorrect();
  };

  return (
    <div className="lab-dnd-card stack-md">
      <div className="row-between">
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 700 }}>Stage 4 — Missing Word Recall</h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            Type or dictate the missing target expression using the meaning cue.
          </p>
        </div>
        <button
          type="button"
          className="ghost"
          style={{ padding: 6 }}
          onClick={() => {
            setAnswers({});
            setChecked({});
            setShowLetterHint({});
          }}
          title="Reset"
        >
          <RotateCcw size={15} />
        </button>
      </div>

      <div className="stack-sm">
        {items.map((item, idx) => {
          const val = answers[item.id] || '';
          const isChecked = Boolean(checked[item.id]);
          const accepted = [item.target_answer, ...(item.accepted_variants || [])].map(normAns);
          const isCorrect = isChecked && accepted.includes(normAns(val));
          const fullSentence = item.sentence_with_blank.replace(/___+/g, item.target_answer);

          return (
            <div key={item.id} className="lab-dnd-row stack-xs">
              <div className="row-between" style={{ gap: 8 }}>
                <span className="lab-tag-pill">
                  {idx + 1} · {item.meaning_hint}
                </span>
                <button
                  type="button"
                  className="ghost"
                  style={{ padding: '3px 8px', fontSize: 12 }}
                  onClick={() =>
                    setShowLetterHint((p) => ({ ...p, [item.id]: !p[item.id] }))
                  }
                >
                  <Lightbulb size={13} />
                  {showLetterHint[item.id] ? item.letter_hint : 'Letter hint'}
                </button>
              </div>

              <div style={{ fontSize: 15, lineHeight: 1.7 }}>{item.sentence_with_blank}</div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={val}
                  onChange={(e) => {
                    setAnswers((p) => ({ ...p, [item.id]: e.target.value }));
                    setChecked((p) => ({ ...p, [item.id]: false }));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && val.trim()) checkOne(item);
                  }}
                  placeholder="Type or speak the missing phrase..."
                  style={{
                    flex: 1,
                    minWidth: 200,
                    borderStyle: 'dashed',
                    borderColor: 'var(--lab-accent-dash)',
                  }}
                />
                <DictateButton
                  onTranscriptCommit={(chunk) =>
                    setAnswers((p) => ({ ...p, [item.id]: chunk.trim() }))
                  }
                />
                <button
                  type="button"
                  className="primary"
                  style={{
                    background: 'var(--lab-accent)',
                    borderColor: 'var(--lab-accent)',
                    borderRadius: 999,
                  }}
                  disabled={!val.trim()}
                  onClick={() => checkOne(item)}
                >
                  <Check size={14} />
                  Check
                </button>
              </div>

              {isChecked && (
                <div className="row-between" style={{ gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
                  <span
                    className={`pill ${isCorrect ? 'pill-green' : 'pill-rose'}`}
                    style={{ fontSize: 12.5, fontWeight: 700 }}
                  >
                    {isCorrect ? 'Correct!' : `Target: ${item.target_answer}`}
                  </span>
                  <SpeakButton text={fullSentence} label="Listen" title="Listen to full sentence" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* =========================================================
   STAGE 5: UNAMBIGUOUS GRAMMAR & FORM CLOZE CARD
   ========================================================= */
export function LabGrammarClozeCard({
  items,
}: {
  items: JsSafeExercisePack['grammar_cloze'];
}) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);

  if (!items || items.length === 0) return null;

  const allBlanks = items.flatMap((it) =>
    it.blanks.map((b) => ({ key: `${it.id}:${b.index}`, accepted: b.accepted }))
  );

  const handleCheckAll = () => {
    setChecked(true);
    const right = allBlanks.filter((b) =>
      b.accepted.map(normAns).includes(normAns(inputs[b.key] || ''))
    ).length;
    if (right === allBlanks.length) playCelebration();
    else if (right > 0) playCorrect();
  };

  const correctCount = checked
    ? allBlanks.filter((b) =>
        b.accepted.map(normAns).includes(normAns(inputs[b.key] || ''))
      ).length
    : 0;

  return (
    <div className="lab-dnd-card stack-md">
      <div className="row-between">
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 700 }}>Stage 5 — Grammar & Form Cloze</h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            Fill each unambiguous grammar slot (verb form, fixed preposition, or word form).
          </p>
        </div>
        <button
          type="button"
          className="ghost"
          style={{ padding: 6 }}
          onClick={() => {
            setInputs({});
            setChecked(false);
          }}
          title="Reset"
        >
          <RotateCcw size={15} />
        </button>
      </div>

      <div className="stack-sm">
        {items.map((item, sIdx) => {
          const parts = item.prompt_sentence.split(/_____+/);
          return (
            <div key={item.id} className="lab-dnd-row stack-xs">
              <div style={{ lineHeight: 2.15 }}>
                <span className="muted" style={{ fontWeight: 700, marginRight: 8 }}>
                  {sIdx + 1}.
                </span>
                {parts.map((seg, pIdx) => {
                  const blank = item.blanks[pIdx];
                  const k = blank ? `${item.id}:${blank.index}` : '';
                  const val = blank ? inputs[k] || '' : '';
                  const isRight =
                    checked &&
                    blank &&
                    blank.accepted.map(normAns).includes(normAns(val));
                  const isWrong = checked && blank && !isRight;

                  return (
                    <React.Fragment key={pIdx}>
                      <span>{seg}</span>
                      {blank && (
                        <input
                          type="text"
                          value={val}
                          onChange={(e) => {
                            setInputs((p) => ({ ...p, [k]: e.target.value }));
                            setChecked(false);
                          }}
                          placeholder={blank.cue}
                          style={{
                            width: Math.max(96, (blank.accepted[0]?.length || 6) * 11),
                            display: 'inline-block',
                            padding: '3px 9px',
                            margin: '0 4px',
                            borderRadius: 9,
                            border: isRight
                              ? '1.5px solid #4D8F5A'
                              : isWrong
                              ? '1.5px solid #C95B7A'
                              : '1.5px dashed var(--lab-accent-dash)',
                            background: isRight
                              ? '#DCF2DF'
                              : isWrong
                              ? '#FCE6EC'
                              : 'var(--lab-accent-hover)',
                            fontWeight: 600,
                            fontSize: 14,
                          }}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>

              {checked && (
                <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Answer:{' '}
                    <strong style={{ color: 'var(--lab-accent-ink)' }}>
                      {item.blanks.map((b) => b.accepted[0]).join(' / ')}
                    </strong>
                  </span>
                  <SpeakButton text={item.full_sentence} label="Listen" title="Listen to sentence" />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="row-between" style={{ gap: 10 }}>
        <button
          type="button"
          className="primary"
          style={{
            background: 'var(--lab-accent)',
            borderColor: 'var(--lab-accent)',
            borderRadius: 999,
            padding: '9px 18px',
          }}
          onClick={handleCheckAll}
        >
          <Check size={15} />
          Check
        </button>

        {checked && (
          <span
            className={`pill ${correctCount === allBlanks.length ? 'pill-green' : 'pill-rose'}`}
            style={{ fontSize: 12.5, fontWeight: 700 }}
          >
            {correctCount} / {allBlanks.length} correct
          </span>
        )}
      </div>
    </div>
  );
}

/* =========================================================
   STAGE 9: CONTEXT TRANSFER SCENARIOS CARD
   ========================================================= */
export function LabContextTransferCard({
  items,
}: {
  items: JsSafeExercisePack['context_transfer'];
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  if (!items || items.length === 0) return null;

  return (
    <div className="lab-dnd-card stack-md">
      <div>
        <h3 style={{ fontSize: 17, fontWeight: 700 }}>Stage 9 — Context Transfer Scenarios</h3>
        <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
          Reuse your target expressions naturally in brand-new situations.
        </p>
      </div>

      <div className="stack-sm">
        {items.map((item, idx) => (
          <div key={item.id} className="lab-dnd-row stack-sm">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="eyebrow" style={{ fontSize: 10 }}>
                Scenario {idx + 1}
              </span>
              {(item.required_vocab || []).map((v, vi) => (
                <span key={vi} className="lab-tag-pill">
                  {v}
                </span>
              ))}
            </div>
            <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.5 }}>{item.scenario}</div>
            <div className="muted" style={{ fontSize: 13, lineHeight: 1.45 }}>
              {item.starter_idea}
            </div>
            <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
              <textarea
                rows={2}
                value={drafts[item.id] || ''}
                onChange={(e) => setDrafts((p) => ({ ...p, [item.id]: e.target.value }))}
                placeholder="Write or dictate your transfer response..."
                style={{
                  flex: 1,
                  borderStyle: 'dashed',
                  borderColor: 'var(--lab-accent-dash)',
                }}
              />
              <DictateButton
                onTranscriptCommit={(chunk) =>
                  setDrafts((p) => ({
                    ...p,
                    [item.id]: p[item.id] ? `${p[item.id]} ${chunk}` : chunk,
                  }))
                }
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
