/**
 * SpeakingFeedbackBox.tsx
 *
 * 1) SpeakingFeedbackBox: compact, no-frills feedback box rendered below each
 *    context_transfer or speaking_prompt question after batched Gemini grading.
 *    Strictly follows speaking_grading_guide.md:
 *     - 4 plain statuses (Natural / Works (Missing Structure) / Needs Polish / Not Recorded)
 *     - Hides empty arrays cleanly
 *     - Collapsible "Show Model Answer" toggle with natural US Listen button
 *     - "Send to Review" toggle button
 *
 * 2) SpeakingReviewCard: fresh-test card for the Review page.
 *    Front shows ONLY question + cue_points + target phrases (NO old transcript,
 *    NO feedback yet). Clicking "Check yourself" reveals saved_feedback from last
 *    time + model_answer, with "Got it" or optional "Re-grade with AI".
 */
import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Eye, NotebookPen, RefreshCw, RotateCcw } from 'lucide-react';
import type { SpeakingAiFeedback, SpeakingAiStatus, SpeakingReviewQueueItem } from '../types/speaking';
import { useLearner } from '../context/LearnerContext';
import { SpeakButton } from './SpeakButton';
import { stopAllDictation } from './DictateButton';
import {
  VoiceRecordTranscribeButton,
  stopAllVoiceRecorders,
} from './VoiceRecordTranscribeButton';
import { gradeContextTransferBatch, gradeSpeakingPromptBatch } from '../utils/geminiGrader';
import { playCorrect } from '../utils/soundEngine';

function formatFeedbackForNote(feedback: SpeakingAiFeedback, question?: string): string {
  const lines: string[] = [];
  if (question) lines.push(`Prompt: ${question}`);
  if (feedback.verdict) lines.push(`Verdict: ${feedback.verdict}`);

  const grammarFixes = feedback.grammar_fixes || [];
  if (grammarFixes.length > 0) {
    lines.push('');
    lines.push('Grammar fixes:');
    for (const g of grammarFixes) {
      lines.push(`• [${g.type.replace(/_/g, ' ')}] "${g.you_said}" → "${g.fix}"${g.note ? ` (${g.note})` : ''}`);
    }
  }

  const upgrades = feedback.native_upgrades || [];
  if (upgrades.length > 0) {
    lines.push('');
    lines.push('More natural phrasing:');
    for (const u of upgrades) {
      lines.push(`• "${u.you_said}" → "${u.more_natural}"${u.why ? ` (${u.why})` : ''}`);
    }
  }

  const missed = feedback.target_check?.missed || [];
  if (missed.length > 0) {
    lines.push('');
    lines.push(`Missed targets: ${missed.join(', ')}`);
  }
  if (feedback.target_check?.how_to_fit_it?.trim()) {
    lines.push(`How to fit it in: ${feedback.target_check.how_to_fit_it.trim()}`);
  }

  const cueMissed = feedback.cue_points_missed || [];
  if (cueMissed.length > 0) {
    lines.push('');
    lines.push(`Cue points missed: ${cueMissed.join('; ')}`);
  }

  return lines.join('\n').trim();
}

const STATUS_META: Record<SpeakingAiStatus, { label: string; cls: string }> = {
  natural: { label: 'Natural', cls: 'ai-badge-natural' },
  works_missing_target: { label: 'Works (Missing Structure)', cls: 'ai-badge-works' },
  needs_polish: { label: 'Needs Polish', cls: 'ai-badge-polish' },
  missing: { label: 'Not Recorded', cls: 'ai-badge-missing' },
};

interface SpeakingFeedbackBoxProps {
  feedback: SpeakingAiFeedback;
  modelAnswer?: string;
  inReview?: boolean;
  onToggleReview?: () => void;
  noteContext?: {
    noteId: string;
    topicId?: string;
    title: string;
    question?: string;
  };
}

export function SpeakingFeedbackBox({
  feedback,
  modelAnswer,
  inReview = false,
  onToggleReview,
  noteContext,
}: SpeakingFeedbackBoxProps) {
  const { snapshot, upsertNote, showToast } = useLearner();
  const [showModel, setShowModel] = useState(false);
  const meta = STATUS_META[feedback.status] ?? STATUS_META.missing;

  const grammarFixes = feedback.grammar_fixes || [];
  const nativeUpgrades = feedback.native_upgrades || [];
  const cueMissed = feedback.cue_points_missed || [];
  const usedList = Array.isArray(feedback.target_check?.used) ? feedback.target_check.used : [];
  const missedList = feedback.target_check?.missed || [];
  const howToFit = feedback.target_check?.how_to_fit_it?.trim() || '';

  const resolvedNoteId = noteContext?.noteId || `sp-fb:${feedback.item_id}`;
  const alreadySavedToNotes = snapshot.notes.some((n) => n.id === resolvedNoteId);

  const handleSaveFeedbackToNotes = async () => {
    const content = formatFeedbackForNote(feedback, noteContext?.question);
    if (!content) return;
    await upsertNote({
      id: resolvedNoteId,
      scope: 'speaking',
      topicId: noteContext?.topicId,
      title: noteContext?.title || `Gemini Feedback — ${feedback.item_id}`,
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
              onClick={handleSaveFeedbackToNotes}
              title="Save Gemini feedback to Notebook"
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
            Grammar fixes
          </div>
          {grammarFixes.map((g, idx) => (
            <div
              key={idx}
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'rgba(250, 236, 212, 0.32)' }}
            >
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="pill pill-gold" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                  {g.type.replace(/_/g, ' ')}
                </span>
                <span style={{ textDecoration: 'line-through', opacity: 0.7 }}>{g.you_said}</span>
                <span>→</span>
                <strong>{g.fix}</strong>
                <SpeakButton text={g.fix} title="Listen to corrected phrase" />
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

      {nativeUpgrades.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            More natural phrasing
          </div>
          {nativeUpgrades.map((u, idx) => (
            <div
              key={idx}
              className="card-flat"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'rgba(221, 236, 248, 0.35)' }}
            >
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span style={{ opacity: 0.75 }}>{u.you_said}</span>
                <span>→</span>
                <strong>{u.more_natural}</strong>
                <SpeakButton text={u.more_natural} title="Listen to natural phrasing" />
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

      {(usedList.length > 0 || missedList.length > 0 || howToFit) && (
        <div className="stack-xs">
          {usedList.length > 0 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Used:
              </span>
              {usedList.map((p, i) => (
                <span key={i} className="pill pill-green" style={{ fontSize: 11.5 }}>
                  {p}
                </span>
              ))}
            </div>
          )}
          {missedList.length > 0 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Missed:
              </span>
              {missedList.map((p, i) => (
                <span key={i} className="pill" style={{ fontSize: 11.5 }}>
                  {p}
                </span>
              ))}
            </div>
          )}
          {howToFit && (
            <div
              className="card-flat row-between"
              style={{ padding: '8px 12px', fontSize: 13.5, background: 'var(--ivory)', gap: 8 }}
            >
              <div>
                <span className="eyebrow" style={{ fontSize: 10, display: 'block', marginBottom: 2 }}>
                  How to fit it in
                </span>
                <span>{howToFit}</span>
              </div>
              <SpeakButton text={howToFit} title="Listen to example" />
            </div>
          )}
        </div>
      )}

      {cueMissed.length > 0 && (
        <div className="stack-xs">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Cue points missed
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5 }}>
            {cueMissed.map((c, idx) => (
              <li key={idx}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {modelAnswer && (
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
              <div className="row-between">
                <span className="eyebrow" style={{ fontSize: 10 }}>
                  Model answer
                </span>
                <SpeakButton text={modelAnswer} label="Listen" title="Listen to model answer" />
              </div>
              <p style={{ fontSize: 14, lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>{modelAnswer}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SpeakingReviewCard({
  item,
  exiting = false,
  onGotIt,
  onResetToday,
  onUpdatedFeedback,
}: {
  item: SpeakingReviewQueueItem;
  exiting?: boolean;
  onGotIt: () => void;
  onResetToday?: () => void;
  onUpdatedFeedback: (updated: SpeakingAiFeedback) => void;
}) {
  const [freshDraft, setFreshDraft] = useState('');
  const [interim, setInterim] = useState('');
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [grading, setGrading] = useState(false);
  const [justGraded, setJustGraded] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [latestFeedback, setLatestFeedback] = useState<SpeakingAiFeedback>(item.saved_feedback);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const meta = STATUS_META[item.last_status] ?? STATUS_META.needs_polish;

  const handleRegrade = async () => {
    stopAllDictation();
    stopAllVoiceRecorders();
    if (!freshDraft.trim()) return;
    setGrading(true);
    setErr(null);
    try {
      let res: SpeakingAiFeedback[];
      if (item.template === 'context_transfer') {
        res = await gradeContextTransferBatch([
          {
            item_id: item.item_id,
            target_frame: item.target[0] || '',
            question: item.question,
            user_transcript: freshDraft,
          },
        ]);
      } else {
        res = await gradeSpeakingPromptBatch(
          item.kind === 'sp2' ? 'Speaking Part 2' : 'Speaking Part 1',
          [
            {
              item_id: item.item_id,
              question: item.question,
              cue_points: item.cue_points,
              target_phrases: item.target,
              model_answer: item.model_answer,
              user_transcript: freshDraft,
            },
          ]
        );
      }
      if (res[0]) {
        setLatestFeedback(res[0]);
        setFlipped(true);
        setJustGraded(true);
        onUpdatedFeedback(res[0]);
        if (res[0].status === 'natural') playCorrect();
      }
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setGrading(false);
    }
  };

  return (
    <div className={`exercise-box surface-speaking ${exiting ? 'review-card-exiting' : ''}`}>
      <div className="row-between" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow">
            Speaking {item.kind === 'sp2' ? 'Part 2' : 'Part 1'} — {item.topic_title}
          </span>
          <span className={`pill ${meta.cls}`} style={{ fontSize: 11 }}>
            Last time: {meta.label}
          </span>
          {justGraded && (
            <span className="pill pill-green" style={{ fontSize: 11 }}>
              Moved to next review day
            </span>
          )}
        </div>
        <SpeakButton text={item.question} title="Listen to question" />
      </div>

      <p style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.45 }}>{item.question}</p>

      {item.cue_points.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14, lineHeight: 1.55 }}>
          {item.cue_points.map((cp, idx) => (
            <li key={idx}>{cp}</li>
          ))}
        </ul>
      )}

      {item.target.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <span className="eyebrow" style={{ fontSize: 10 }}>
            Target:
          </span>
          {item.target.map((t, i) => (
            <span key={i} className="pill pill-rose" style={{ fontSize: 12 }}>
              {t}
            </span>
          ))}
        </div>
      )}

      {/* Fresh attempt box — starts blank so Mandy tests herself without seeing old transcript */}
      <textarea
        rows={3}
        value={freshDraft}
        onChange={(e) => setFreshDraft(e.target.value)}
        placeholder="Speak fresh using the mic below (or type) before checking your past feedback..."
        style={{ width: '100%', resize: 'vertical' }}
      />

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Hearing: {interim}...
        </div>
      )}

      {audioUrl && <audio controls src={audioUrl} style={{ width: '100%', height: 36 }} />}

      {err && <div style={{ fontSize: 13, color: '#9c4545' }}>{err}</div>}

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <VoiceRecordTranscribeButton
          compact
          label={audioUrl ? 'Record again' : 'Record & transcribe'}
          onInterimChange={setInterim}
          onTranscriptCommit={(chunk) =>
            setFreshDraft((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
          }
          onAudioReady={(blob) => {
            if (audioUrl) URL.revokeObjectURL(audioUrl);
            setAudioUrl(URL.createObjectURL(blob));
          }}
          onError={setErr}
        />
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              stopAllDictation();
              setFlipped((v) => !v);
            }}
          >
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
            <button
              type="button"
              className="ghost"
              onClick={() => {
                stopAllDictation();
                onResetToday();
              }}
              title="Reset back to today (+0)"
            >
              <RotateCcw size={14} />
              Still tricky
            </button>
          )}
          <button
            type="button"
            className="primary"
            onClick={() => {
              stopAllDictation();
              playCorrect();
              onGotIt();
            }}
          >
            <Check size={14} />
            {justGraded ? 'Done' : 'Got it'}
          </button>
        </div>
      </div>

      {flipped && (
        <SpeakingFeedbackBox
          feedback={latestFeedback}
          modelAnswer={item.model_answer}
          noteContext={{
            noteId: `sp-fb:${item.queue_id}`,
            topicId: item.sourceId,
            title: `${item.topic_title} — Gemini feedback`,
            question: item.question,
          }}
        />
      )}
    </div>
  );
}
