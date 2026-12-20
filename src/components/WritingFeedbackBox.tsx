/**
 * WritingFeedbackBox.tsx
 *
 * 1) WritingSentenceFeedbackBox: compact C1-C2 written critique for Rewrites,
 *    Transfers, and Construct Practice (4 statuses, hidden empty arrays, collapsible
 *    Model Answer, Save to Notes, Send to Review).
 * 2) WritingParagraphFeedbackBox: structured C1-C2 editorial critique for
 *    Paragraphs / Craft / Essays (Task & Logic, Cohesion & Flow, Grammar/Collocation,
 *    Precision Upgrades, Target Expression Check, Save to Notes).
 * 3) WritingReviewCard: fresh-test flip card for ReviewPage (mirrors SpeakingReviewCard:
 *    front shows ONLY prompt + cue + last status; flip reveals past Gemini feedback +
 *    model answer; Re-grade with AI, Got it, or Still tricky).
 */
import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  NotebookPen,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type {
  WritingParagraphFeedback,
  WritingParagraphStatus,
  WritingReviewQueueItem,
  WritingSentenceFeedback,
  WritingSentenceStatus,
} from '../types/writingAi';
import { useLearner } from '../context/LearnerContext';
import { gradeWritingSentenceBatch } from '../utils/writingGrader';
import { playCorrect } from '../utils/soundEngine';

const SENTENCE_STATUS_META: Record<WritingSentenceStatus, { label: string; cls: string }> = {
  accurate: { label: 'Accurate', cls: 'ai-badge-natural' },
  works_missing_target: { label: 'Works (Missing Requirement)', cls: 'ai-badge-works' },
  needs_polish: { label: 'Needs Polish', cls: 'ai-badge-polish' },
  missing: { label: 'Not Written', cls: 'ai-badge-missing' },
};

const PARAGRAPH_STATUS_META: Record<WritingParagraphStatus, { label: string; cls: string }> = {
  strong: { label: 'Strong C1–C2', cls: 'ai-badge-natural' },
  works_missing_target: { label: 'Works (Missing Targets)', cls: 'ai-badge-works' },
  needs_polish: { label: 'Needs Polish', cls: 'ai-badge-polish' },
  missing: { label: 'Too Short', cls: 'ai-badge-missing' },
};

function formatSentenceFeedbackNote(fb: WritingSentenceFeedback, prompt?: string): string {
  const lines: string[] = [];
  if (prompt) lines.push(`Prompt: ${prompt}`);
  if (fb.verdict) lines.push(`Verdict: ${fb.verdict}`);
  if (fb.grammar_fixes?.length) {
    lines.push('');
    lines.push('Grammar & collocation fixes:');
    for (const g of fb.grammar_fixes) {
      lines.push(`• [${g.type.replace(/_/g, ' ')}] "${g.you_wrote}" → "${g.fix}"${g.note ? ` (${g.note})` : ''}`);
    }
  }
  if (fb.collocation_and_style?.length) {
    lines.push('');
    lines.push('Sharper written phrasing:');
    for (const u of fb.collocation_and_style) {
      lines.push(`• "${u.you_wrote}" → "${u.sharper_written}"${u.why ? ` (${u.why})` : ''}`);
    }
  }
  if (fb.requirement_check?.how_to_fix?.trim()) {
    lines.push('');
    lines.push(`How to meet requirement: ${fb.requirement_check.how_to_fix.trim()}`);
  }
  return lines.join('\n').trim();
}

function formatParagraphFeedbackNote(fb: WritingParagraphFeedback, prompt?: string): string {
  const lines: string[] = [];
  if (prompt) lines.push(`Prompt: ${prompt}`);
  if (fb.verdict) lines.push(`Verdict: ${fb.verdict}`);
  if (fb.strengths?.length) {
    lines.push('');
    lines.push(`Strengths: ${fb.strengths.join('; ')}`);
  }
  if (fb.task_and_logic?.trim()) lines.push(`Task & Logic: ${fb.task_and_logic.trim()}`);
  if (fb.cohesion_and_flow?.trim()) lines.push(`Cohesion & Flow: ${fb.cohesion_and_flow.trim()}`);
  if (fb.grammar_and_collocation_fixes?.length) {
    lines.push('');
    lines.push('Grammar & collocation fixes:');
    for (const g of fb.grammar_and_collocation_fixes) {
      lines.push(`• [${g.type.replace(/_/g, ' ')}] "${g.you_wrote}" → "${g.fix}"${g.note ? ` (${g.note})` : ''}`);
    }
  }
  if (fb.precision_upgrades?.length) {
    lines.push('');
    lines.push('Precision upgrades:');
    for (const u of fb.precision_upgrades) {
      lines.push(`• "${u.you_wrote}" → "${u.sharper_written}"${u.why ? ` (${u.why})` : ''}`);
    }
  }
  if (fb.target_check?.how_to_weave_in?.trim()) {
    lines.push('');
    lines.push(`How to weave in targets: ${fb.target_check.how_to_weave_in.trim()}`);
  }
  return lines.join('\n').trim();
}

/* =========================================================
   1. SENTENCE DRILL FEEDBACK BOX (Rewrites / Transfers / Constructs)
   ========================================================= */
export function WritingSentenceFeedbackBox({
  feedback,
  modelAnswer,
  guidance,
  inReview = false,
  onToggleReview,
  noteContext,
}: {
  feedback: WritingSentenceFeedback;
  modelAnswer?: string;
  guidance?: string;
  inReview?: boolean;
  onToggleReview?: () => void;
  noteContext?: {
    noteId: string;
    topicId?: string;
    unitId?: string;
    title: string;
    prompt?: string;
  };
}) {
  const { snapshot, upsertNote, showToast } = useLearner();
  const [showModel, setShowModel] = useState(false);
  const meta = SENTENCE_STATUS_META[feedback.status] ?? SENTENCE_STATUS_META.missing;

  const grammarFixes = feedback.grammar_fixes || [];
  const styleUpgrades = feedback.collocation_and_style || [];
  const howToFix = feedback.requirement_check?.how_to_fix?.trim() || '';

  const resolvedNoteId = noteContext?.noteId || `wr-fb:${feedback.item_id}`;
  const alreadySavedToNotes = snapshot.notes.some((n) => n.id === resolvedNoteId);

  const handleSaveToNotes = async () => {
    const content = formatSentenceFeedbackNote(feedback, noteContext?.prompt);
    if (!content) return;
    await upsertNote({
      id: resolvedNoteId,
      scope: 'unit',
      topicId: noteContext?.topicId,
      unitId: noteContext?.unitId,
      title: noteContext?.title || `Writing feedback — ${feedback.item_id}`,
      content,
    });
    playCorrect();
    showToast('Saved feedback to Notebook');
  };

  return (
    <div className="ai-feedback-box">
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className={`pill ${meta.cls}`} style={{ fontWeight: 700 }}>
          {meta.label}
        </span>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {feedback.status !== 'missing' && (
            <button
              type="button"
              className={alreadySavedToNotes ? 'primary' : 'ghost'}
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={handleSaveToNotes}
            >
              <NotebookPen size={12} />
              {alreadySavedToNotes ? 'Saved to Notes' : 'Save to Notes'}
            </button>
          )}
          {onToggleReview && feedback.status !== 'missing' && (
            <button
              type="button"
              className={inReview ? 'primary' : 'ghost'}
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={onToggleReview}
            >
              <RotateCcw size={12} />
              {inReview ? 'In Review' : 'Send to Review'}
            </button>
          )}
        </div>
      </div>

      <p style={{ fontSize: 14.5, lineHeight: 1.55, fontWeight: 600 }}>{feedback.verdict}</p>

      {grammarFixes.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Grammar & collocation fixes
          </div>
          {grammarFixes.map((g, idx) => (
            <div
              key={idx}
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'rgba(250, 236, 212, 0.34)' }}
            >
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="pill pill-gold" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                  {g.type.replace(/_/g, ' ')}
                </span>
                <span style={{ textDecoration: 'line-through', opacity: 0.7 }}>{g.you_wrote}</span>
                <span>→</span>
                <strong>{g.fix}</strong>
              </div>
              {g.note && (
                <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
                  {g.note}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {styleUpgrades.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Sharper written phrasing
          </div>
          {styleUpgrades.map((u, idx) => (
            <div
              key={idx}
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'rgba(221, 236, 248, 0.36)' }}
            >
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span style={{ opacity: 0.75 }}>{u.you_wrote}</span>
                <span>→</span>
                <strong>{u.sharper_written}</strong>
              </div>
              {u.why && (
                <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
                  {u.why}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {howToFix && (
        <div
          className="card-flat"
          style={{ padding: '8px 12px', fontSize: 13.5, background: 'var(--ivory)' }}
        >
          <span className="eyebrow" style={{ fontSize: 10, display: 'block', marginBottom: 2 }}>
            How to satisfy the requirement
          </span>
          <span>{howToFix}</span>
        </div>
      )}

      {(modelAnswer || guidance) && (
        <div>
          <button
            type="button"
            className="ghost"
            style={{ padding: '4px 8px', fontSize: 12.5 }}
            onClick={() => setShowModel((v) => !v)}
          >
            {showModel ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {showModel ? 'Hide Model Answer' : 'Show Model Answer'}
          </button>
          {showModel && (
            <div
              className="card-flat stack-xs"
              style={{ marginTop: 6, padding: '10px 14px', background: 'var(--ivory)' }}
            >
              <span className="eyebrow" style={{ fontSize: 10 }}>
                Reference model
              </span>
              {modelAnswer && (
                <p style={{ fontSize: 14, lineHeight: 1.65, fontWeight: 600, whiteSpace: 'pre-wrap' }}>
                  {modelAnswer}
                </p>
              )}
              {guidance && (
                <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                  {guidance}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* =========================================================
   2. EXTENDED PARAGRAPH / ESSAY FEEDBACK BOX (LongTextEditor)
   ========================================================= */
export function WritingParagraphFeedbackBox({
  feedback,
  noteContext,
}: {
  feedback: WritingParagraphFeedback;
  noteContext: {
    noteId: string;
    topicId?: string;
    unitId?: string;
    title: string;
    prompt: string;
  };
}) {
  const { snapshot, upsertNote, showToast } = useLearner();
  const meta = PARAGRAPH_STATUS_META[feedback.status] ?? PARAGRAPH_STATUS_META.missing;

  const alreadySaved = snapshot.notes.some((n) => n.id === noteContext.noteId);

  const handleSave = async () => {
    const content = formatParagraphFeedbackNote(feedback, noteContext.prompt);
    if (!content) return;
    await upsertNote({
      id: noteContext.noteId,
      scope: 'unit',
      topicId: noteContext.topicId,
      unitId: noteContext.unitId,
      title: noteContext.title,
      content,
    });
    playCorrect();
    showToast('Saved feedback to Notebook');
  };

  return (
    <div className="ai-feedback-box">
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className={`pill ${meta.cls}`} style={{ fontWeight: 700 }}>
          {meta.label}
        </span>
        {feedback.status !== 'missing' && (
          <button
            type="button"
            className={alreadySaved ? 'primary' : 'ghost'}
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={handleSave}
          >
            <NotebookPen size={12} />
            {alreadySaved ? 'Saved to Notes' : 'Save to Notes'}
          </button>
        )}
      </div>

      <p style={{ fontSize: 14.5, lineHeight: 1.55, fontWeight: 600 }}>{feedback.verdict}</p>

      {feedback.strengths?.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            What worked well
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.55 }}>
            {feedback.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      {feedback.task_and_logic?.trim() && (
        <div className="card-flat" style={{ padding: '9px 12px', fontSize: 13.5, background: 'var(--ivory)' }}>
          <div className="eyebrow" style={{ fontSize: 10, marginBottom: 2 }}>
            Task & logic
          </div>
          <div>{feedback.task_and_logic}</div>
        </div>
      )}

      {feedback.cohesion_and_flow?.trim() && (
        <div className="card-flat" style={{ padding: '9px 12px', fontSize: 13.5, background: 'var(--ivory)' }}>
          <div className="eyebrow" style={{ fontSize: 10, marginBottom: 2 }}>
            Cohesion & flow
          </div>
          <div>{feedback.cohesion_and_flow}</div>
        </div>
      )}

      {feedback.grammar_and_collocation_fixes?.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Grammar & collocation fixes
          </div>
          {feedback.grammar_and_collocation_fixes.map((g, idx) => (
            <div
              key={idx}
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'rgba(250, 236, 212, 0.34)' }}
            >
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="pill pill-gold" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                  {g.type.replace(/_/g, ' ')}
                </span>
                <span style={{ textDecoration: 'line-through', opacity: 0.7 }}>{g.you_wrote}</span>
                <span>→</span>
                <strong>{g.fix}</strong>
              </div>
              {g.note && (
                <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
                  {g.note}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {feedback.precision_upgrades?.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Precision & style upgrades
          </div>
          {feedback.precision_upgrades.map((u, idx) => (
            <div
              key={idx}
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'rgba(221, 236, 248, 0.36)' }}
            >
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span style={{ opacity: 0.75 }}>{u.you_wrote}</span>
                <span>→</span>
                <strong>{u.sharper_written}</strong>
              </div>
              {u.why && (
                <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
                  {u.why}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {(feedback.target_check?.used?.length > 0 ||
        feedback.target_check?.missed?.length > 0 ||
        feedback.target_check?.how_to_weave_in?.trim()) && (
        <div className="stack-xs">
          {feedback.target_check.used?.length > 0 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Used:
              </span>
              {feedback.target_check.used.map((p, i) => (
                <span key={i} className="pill pill-green" style={{ fontSize: 11.5 }}>
                  {p}
                </span>
              ))}
            </div>
          )}
          {feedback.target_check.missed?.length > 0 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Missed:
              </span>
              {feedback.target_check.missed.map((p, i) => (
                <span key={i} className="pill" style={{ fontSize: 11.5 }}>
                  {p}
                </span>
              ))}
            </div>
          )}
          {feedback.target_check.how_to_weave_in?.trim() && (
            <div
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'var(--ivory)' }}
            >
              <span className="eyebrow" style={{ fontSize: 10, display: 'block', marginBottom: 2 }}>
                How to weave targets in
              </span>
              <span>{feedback.target_check.how_to_weave_in}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* =========================================================
   3. WRITING AI REVIEW CARD (Fresh front -> Flip to past feedback)
   ========================================================= */
export function WritingReviewCard({
  item,
  exiting = false,
  onGotIt,
  onResetToday,
  onUpdatedFeedback,
}: {
  item: WritingReviewQueueItem;
  exiting?: boolean;
  onGotIt: () => void;
  onResetToday?: () => void;
  onUpdatedFeedback: (updated: WritingSentenceFeedback) => void;
}) {
  const [freshDraft, setFreshDraft] = useState('');
  const [flipped, setFlipped] = useState(false);
  const [grading, setGrading] = useState(false);
  const [justGraded, setJustGraded] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [latestFeedback, setLatestFeedback] = useState<WritingSentenceFeedback>(
    item.saved_feedback
  );

  const meta = SENTENCE_STATUS_META[item.last_status] ?? SENTENCE_STATUS_META.needs_polish;
  const kindLabel =
    item.kind === 'transfer'
      ? 'Transfer'
      : item.kind === 'source_rewrite'
      ? 'Construct Practice'
      : 'Rewrite';

  const handleRegrade = async () => {
    if (!freshDraft.trim()) return;
    setGrading(true);
    setErr(null);
    try {
      const res = await gradeWritingSentenceBatch([
        {
          item_id: item.item_id,
          task_type: item.kind,
          prompt: item.prompt,
          cue: item.cue,
          new_context: item.badgeText,
          criteria: item.criteria,
          model_answer: item.model_answer,
          user_answer: freshDraft,
        },
      ]);
      if (res[0]) {
        setLatestFeedback(res[0]);
        setFlipped(true);
        setJustGraded(true);
        onUpdatedFeedback(res[0]);
        if (res[0].status === 'accurate') playCorrect();
      }
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setGrading(false);
    }
  };

  return (
    <div className={`exercise-box surface-writing ${exiting ? 'review-card-exiting' : ''}`}>
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow">
            Writing {kindLabel} — {item.topicTitle}
          </span>
          {item.badgeText && <span className="pill">{item.badgeText}</span>}
          <span className={`pill ${meta.cls}`} style={{ fontSize: 11 }}>
            Last time: {meta.label}
          </span>
          {justGraded && (
            <span className="pill pill-green" style={{ fontSize: 11 }}>
              Scheduled for next review
            </span>
          )}
        </div>
      </div>

      <p style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.5 }}>{item.prompt}</p>

      {item.cue && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="eyebrow" style={{ fontSize: 10 }}>
            Cue:
          </span>
          <span className="pill pill-purple">{item.cue}</span>
        </div>
      )}

      {/* Fresh attempt box — starts blank so Mandy writes fresh without seeing old text */}
      <textarea
        rows={3}
        value={freshDraft}
        onChange={(e) => setFreshDraft(e.target.value)}
        placeholder="Write a fresh version before checking your past feedback..."
        style={{ width: '100%', resize: 'vertical' }}
      />

      {err && <div style={{ fontSize: 13, color: '#9c4545' }}>{err}</div>}

      <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" onClick={() => setFlipped((v) => !v)}>
          <Eye size={14} />
          {flipped ? 'Hide past feedback' : 'Check yourself'}
        </button>
        <button
          type="button"
          disabled={!freshDraft.trim() || grading}
          onClick={handleRegrade}
        >
          <RefreshCw size={14} />
          {grading ? 'Grading...' : 'Re-grade with AI'}
        </button>
        {onResetToday && (
          <button type="button" className="ghost" onClick={onResetToday}>
            <RotateCcw size={14} />
            Still tricky
          </button>
        )}
        <button
          type="button"
          className="primary"
          onClick={() => {
            playCorrect();
            onGotIt();
          }}
        >
          <Check size={14} />
          {justGraded ? 'Done' : 'Got it'}
        </button>
      </div>

      {flipped && (
        <WritingSentenceFeedbackBox
          feedback={latestFeedback}
          modelAnswer={item.model_answer}
          guidance={item.guidance}
          noteContext={{
            noteId: `wr-fb:${item.queue_id}`,
            topicId: item.topicId,
            unitId: item.unitId,
            title: `${item.topicTitle} — ${kindLabel} feedback`,
            prompt: item.prompt,
          }}
        />
      )}
    </div>
  );
}
