/**
 * SentenceEditor.tsx
 *
 * Reusable open-response sentence editor for:
 *  - Unit key-word rewrites, additional grammar rewrites
 *  - Topic Reading construct practice (model rewrites, contextual_reformulation, source_model_reconstruction)
 *  - Cross-topic Transfer Practice (supporting uncued mode with hidden optional_cue)
 *  - Knowledge retrieval & reading comprehension open answers
 */
import React, { useState } from 'react';
import { Bookmark, CheckCircle2, Eye, FolderPlus, Lightbulb, RotateCcw } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import type { AttemptKind } from '../../data/learnerDb';
import { playCorrect } from '../../utils/soundEngine';
import { SpeakButton } from '../SpeakButton';
import { DictateButton, stopAllDictation } from '../DictateButton';

interface SentenceEditorProps {
  itemId: string;
  kind: AttemptKind;
  topicId: string;
  unitId?: string;
  contextId?: string;
  targetLabel?: string;
  eyebrow?: string;
  badgeText?: string;
  originalPrompt: string;
  cue?: string;
  hideCueByDefault?: boolean;
  modelAnswer: string;
  guidance?: string;
  answerKind?: string;
  criteria?: string[];
  referenceIllustration?: string;
  /** When true (in Review), always start blank & unrevealed so Mandy tests herself fresh */
  freshReviewMode?: boolean;
  /** Optional delay (ms) before persisting a passing self-rating so green stays visible */
  deferPersistMs?: number;
  /** Optional quiet badge showing previous self-rating (e.g., "Last time: Close") without showing past text */
  lastStatusHint?: string;
  onRated?: (correct: boolean) => void;
}

export function SentenceEditor({
  itemId,
  kind,
  topicId,
  unitId,
  contextId,
  targetLabel,
  eyebrow,
  badgeText,
  originalPrompt,
  cue,
  hideCueByDefault = false,
  modelAnswer,
  guidance,
  answerKind,
  criteria,
  referenceIllustration,
  freshReviewMode = false,
  deferPersistMs = 0,
  lastStatusHint,
  onRated,
}: SentenceEditorProps) {
  const {
    snapshot,
    logAttempt,
    clearAttempts,
    markMastery,
    upsertPortfolio,
    showToast,
    isSaved,
    toggleSaved,
  } = useLearner();
  const savedAttempt = snapshot.attempts[itemId];

  const [draft, setDraft] = useState(() => (freshReviewMode ? '' : savedAttempt?.answer ?? ''));
  const [interim, setInterim] = useState('');
  const [cueRevealed, setCueRevealed] = useState(
    () => !hideCueByDefault || (!freshReviewMode && Boolean(savedAttempt))
  );
  const [revealed, setRevealed] = useState(() => (!freshReviewMode && Boolean(savedAttempt)));
  const [rated, setRated] = useState<'correct' | 'close' | 'revisit' | null>(() => {
    if (freshReviewMode || !savedAttempt) return null;
    if (savedAttempt.rating) return savedAttempt.rating;
    return null;
  });

  const saved = isSaved('grammar', itemId);
  const isCriteriaMode = answerKind === 'criteria_with_prior_form_illustration';

  const handleReveal = async () => {
    stopAllDictation();
    setRevealed(true);
    // Persist typed draft immediately without setting `rating` until explicitly self-rated
    if (!freshReviewMode && !savedAttempt && draft.trim()) {
      await logAttempt({
        itemId,
        kind,
        topicId,
        unitId,
        correct: true,
        assisted: true,
        answer: draft,
      });
    }
  };

  const handleReset = async () => {
    stopAllDictation();
    if (!freshReviewMode) await clearAttempts([itemId]);
    setDraft('');
    setInterim('');
    setCueRevealed(!hideCueByDefault);
    setRevealed(false);
    setRated(null);
  };

  const handleRate = async (rating: 'correct' | 'close' | 'revisit') => {
    stopAllDictation();
    setRated(rating);
    const isRight = rating !== 'revisit';
    const isAssisted = rating === 'close' || (hideCueByDefault && cueRevealed);
    if (rating === 'correct') playCorrect();

    onRated?.(isRight);

    const persist = async () => {
      await logAttempt({
        itemId,
        kind,
        topicId,
        unitId,
        correct: isRight,
        assisted: isAssisted,
        answer: draft,
        rating,
      });

      if (contextId && unitId) {
        await markMastery({
          contextId,
          topicId,
          unitId,
          target: targetLabel || cue || itemId,
          minStage: rating === 'correct' ? 4 : rating === 'close' ? 3 : 2,
          outcome: rating === 'correct' ? 'correct' : rating === 'close' ? 'assisted' : 'wrong',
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

  const handleSaveToPortfolio = async () => {
    stopAllDictation();
    if (!draft.trim()) return;
    await upsertPortfolio({
      id: `rewrite:${itemId}`,
      kind: 'rewrite',
      promptId: itemId,
      promptText: cue ? `${originalPrompt} [${cue}]` : originalPrompt,
      topicId,
      unitId,
      text: draft.trim(),
      wordCount: draft.trim().split(/\s+/).filter(Boolean).length,
      selfNotes: guidance || modelAnswer,
    });
    if (!savedAttempt) {
      await logAttempt({
        itemId,
        kind,
        topicId,
        unitId,
        correct: true,
        assisted: false,
        answer: draft.trim(),
      });
    }
    showToast('Saved to Portfolio');
  };

  return (
    <div
      className={`exercise-box ${
        rated === 'correct' ? 'correct' : rated === 'revisit' ? 'wrong' : ''
      }`}
    >
      <div className="row-between">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          {badgeText && <span className="pill pill-blue">{badgeText}</span>}
          {lastStatusHint && <span className="pill pill-peach">{lastStatusHint}</span>}
          {hideCueByDefault && !cueRevealed && (
            <span className="pill pill-peach">Uncued</span>
          )}
        </div>
        <button
          type="button"
          className="ghost"
          style={{ padding: '4px 8px' }}
          onClick={() =>
            toggleSaved({
              type: 'grammar',
              id: itemId,
              title: cue ? `Rewrite (${cue})` : originalPrompt.slice(0, 60),
              subtitle: modelAnswer,
              topicId,
              unitId,
            })
          }
          title="Save to My Collection"
        >
          <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div>
        <p style={{ fontSize: 15.5, fontWeight: 600, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
          {originalPrompt}
        </p>
      </div>

      {cue && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {cueRevealed ? (
            <>
              <span className="eyebrow">Cue</span>
              <span className="keyword-pill">{cue}</span>
            </>
          ) : (
            <button
              type="button"
              className="ghost"
              style={{ padding: '4px 10px', fontSize: 12.5 }}
              onClick={() => setCueRevealed(true)}
            >
              <Lightbulb size={13} />
              Show cue
            </button>
          )}
        </div>
      )}

      <textarea
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Write or dictate your response before comparing..."
        style={{ width: '100%', resize: 'vertical' }}
      />

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Hearing: {interim}...
        </div>
      )}

      <div className="row-between">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <DictateButton
            compact
            onInterimChange={setInterim}
            onTranscriptCommit={(chunk) =>
              setDraft((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
            }
          />
          <span className="muted" style={{ fontSize: 12.5 }}>
            {draft.trim() ? `${draft.trim().split(/\s+/).length} words` : 'Attempt first to reveal'}
          </span>
        </div>
        <div className="row">
          {(revealed || draft.trim()) && (
            <button type="button" className="ghost" onClick={handleReset} title="Clear saved response">
              <RotateCcw size={14} />
              Reset
            </button>
          )}
          {draft.trim() && (
            <button type="button" onClick={handleSaveToPortfolio}>
              <FolderPlus size={14} />
              Save to Portfolio
            </button>
          )}
          <button
            type="button"
            className="primary"
            onClick={handleReveal}
            disabled={!draft.trim() && !revealed}
          >
            <Eye size={14} />
            {revealed ? 'Comparison open' : isCriteriaMode ? 'Check criteria' : 'Compare with model'}
          </button>
        </div>
      </div>

      {revealed && (
        <div className="card-flat stack-sm" style={{ background: 'var(--ivory)', padding: '14px 16px' }}>
          {isCriteriaMode ? (
            <>
              <div className="eyebrow">Open assessment guidance</div>
              <p style={{ fontSize: 14, lineHeight: 1.6 }}>{modelAnswer}</p>
              {criteria && criteria.length > 0 && (
                <ul style={{ margin: '4px 0', paddingLeft: 18, fontSize: 13.5, lineHeight: 1.55 }}>
                  {criteria.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              )}
              {referenceIllustration && (
                <div className="notes-box" style={{ marginTop: 6 }}>
                  <div className="notes-box-title">
                    Prior form illustration (form exemplar only — not an answer to the new case)
                  </div>
                  <div className="notes-box-line" style={{ fontWeight: 600 }}>
                    {referenceIllustration}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="row-between">
                <div className="eyebrow">Reference model</div>
                <SpeakButton text={modelAnswer} label="Listen" title="Listen to model sentence" />
              </div>
              <p style={{ fontWeight: 700, fontSize: 15, whiteSpace: 'pre-wrap' }}>{modelAnswer}</p>
              {guidance && (
                <p className="muted" style={{ fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
                  {guidance}
                </p>
              )}
            </>
          )}

          <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 10, marginTop: 4 }}>
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              How accurate was your version?
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className={rated === 'correct' ? 'primary' : ''}
                onClick={() => handleRate('correct')}
              >
                <CheckCircle2 size={14} />
                Correct
              </button>
              <button
                type="button"
                className={rated === 'close' ? 'primary' : ''}
                onClick={() => handleRate('close')}
              >
                Close
              </button>
              <button
                type="button"
                className={rated === 'revisit' ? 'primary' : ''}
                onClick={() => handleRate('revisit')}
              >
                Revisit in Review
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
