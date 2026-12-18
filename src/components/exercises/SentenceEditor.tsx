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

  const [draft, setDraft] = useState(() => savedAttempt?.answer ?? '');
  const [cueRevealed, setCueRevealed] = useState(() => !hideCueByDefault || Boolean(savedAttempt));
  const [revealed, setRevealed] = useState(() => Boolean(savedAttempt));
  const [rated, setRated] = useState<'independent' | 'assisted' | 'review' | null>(() => {
    if (!savedAttempt) return null;
    if (!savedAttempt.correct) return 'review';
    return savedAttempt.assisted ? 'assisted' : 'independent';
  });

  const saved = isSaved('grammar', itemId);
  const isCriteriaMode = answerKind === 'criteria_with_prior_form_illustration';

  const handleReveal = async () => {
    setRevealed(true);
    // Persist the draft immediately so switching tabs never loses typed work
    if (!savedAttempt && draft.trim()) {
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
    await clearAttempts([itemId]);
    setDraft('');
    setCueRevealed(!hideCueByDefault);
    setRevealed(false);
    setRated(null);
  };

  const handleRate = async (rating: 'independent' | 'assisted' | 'review') => {
    setRated(rating);
    const isRight = rating !== 'review';
    const isAssisted = rating === 'assisted' || (hideCueByDefault && cueRevealed);

    await logAttempt({
      itemId,
      kind,
      topicId,
      unitId,
      correct: isRight,
      assisted: isAssisted,
      answer: draft,
    });

    if (contextId && unitId) {
      await markMastery({
        contextId,
        topicId,
        unitId,
        target: targetLabel || cue || itemId,
        minStage: rating === 'independent' ? 4 : rating === 'assisted' ? 3 : 2,
        outcome: rating === 'independent' ? 'correct' : rating === 'assisted' ? 'assisted' : 'wrong',
      });
    }

    onRated?.(isRight);
  };

  const handleSaveToPortfolio = async () => {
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
        rated === 'independent' ? 'correct' : rated === 'review' ? 'wrong' : ''
      }`}
    >
      <div className="row-between">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          {badgeText && <span className="pill pill-blue">{badgeText}</span>}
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
        placeholder="Write your response before comparing..."
        style={{ width: '100%', resize: 'vertical' }}
      />

      <div className="row-between">
        <span className="muted" style={{ fontSize: 12.5 }}>
          {draft.trim() ? `${draft.trim().split(/\s+/).length} words` : 'Attempt first to reveal'}
        </span>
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
              <div className="eyebrow">Reference model</div>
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
                className={rated === 'independent' ? 'primary' : ''}
                onClick={() => handleRate('independent')}
              >
                <CheckCircle2 size={14} />
                Accurate & natural
              </button>
              <button
                type="button"
                className={rated === 'assisted' ? 'primary' : ''}
                onClick={() => handleRate('assisted')}
              >
                Close (needs small tweak)
              </button>
              <button
                type="button"
                className={rated === 'review' ? 'primary' : ''}
                onClick={() => handleRate('review')}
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
