/**
 * AudioRecorder.tsx
 *
 * Upgraded Speaking Practice inside Writing Units:
 *  - Single-click simultaneous Voice Recording + Live Transcription (`VoiceRecordTranscribeButton`)
 *  - Instant `<audio controls>` playback so Mandy hears how she sounds
 *  - Gemini AI Speaking Coach grading (`gradeSpeakingPromptBatch`) with `Save to Notes`
 *    and Spaced Repetition (`speakingReviewQueue`, advancing to next SR day on every check!)
 *  - Saves both audio Blob + transcript into IndexedDB Portfolio
 */
import React, { useEffect, useState } from 'react';
import { Save, Sparkles, Trash2 } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import { gradeSpeakingPromptBatch } from '../../utils/geminiGrader';
import { playCorrect } from '../../utils/soundEngine';
import { SpeakingFeedbackBox } from '../SpeakingFeedbackBox';
import { BearProgressBar } from '../BearProgressBar';
import { SpeakButton } from '../SpeakButton';
import {
  VoiceRecordTranscribeButton,
  stopAllVoiceRecorders,
} from '../VoiceRecordTranscribeButton';

interface AudioRecorderProps {
  promptId: string;
  topicId?: string;
  topicTitle?: string;
  unitId?: string;
  eyebrow?: string;
  prompt: string;
  targetPhrases?: string[];
  onSaved?: () => void;
}

export function AudioRecorder({
  promptId,
  topicId,
  topicTitle,
  unitId,
  eyebrow,
  prompt,
  targetPhrases = [],
  onSaved,
}: AudioRecorderProps) {
  const {
    snapshot,
    upsertPortfolio,
    logAttempt,
    saveSpeakingFeedbackBatch,
    saveWritingDraft,
    pushSpeakingReview,
    removeSpeakingReview,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();

  const existing = snapshot.portfolio.find((p) => p.promptId === promptId && p.kind === 'speaking');
  const storageKey = `writing-sp::${promptId}`;
  const draftKey = `speaking_wr:${promptId}`;
  const lsDraftKey = `mandy_draft:${draftKey}`;
  const savedFeedback = snapshot.speakingFeedback?.[storageKey];
  const inReview = snapshot.speakingReviewQueue.some((q) => q.queue_id === storageKey);
  const jobId = `sp-wr:${promptId}`;
  const activeJob = activeGradingJobs.find((j) => j.id === jobId);

  const [blob, setBlob] = useState<Blob | null>(existing?.audioBlob ?? null);
  const [durationSec, setDurationSec] = useState<number>(existing?.durationSec ?? 0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState(() => {
    try {
      const local = localStorage.getItem(lsDraftKey);
      if (local !== null && local.length > 0) return local;
    } catch {
      // ignore
    }
    return snapshot.writingDrafts?.[draftKey] ?? existing?.text ?? '';
  });
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    try {
      if (notes.length > 0) localStorage.setItem(lsDraftKey, notes);
      else localStorage.removeItem(lsDraftKey);
    } catch {
      // ignore
    }
    const timer = window.setTimeout(() => {
      saveWritingDraft(draftKey, notes);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [notes, draftKey, lsDraftKey, saveWritingDraft]);

  useEffect(() => {
    if (!blob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  const handleCheckWithGemini = async () => {
    stopAllVoiceRecorders();
    if (!notes.trim()) return;
    setChecking(true);
    setError(null);
    const snapshotNotes = notes;
    try {
      await runGradingJob(jobId, 'speaking', 'Grading speaking...', async () => {
        const results = await gradeSpeakingPromptBatch('Speaking Part 1', [
          {
            item_id: promptId,
            question: prompt,
            cue_points: [],
            target_phrases: targetPhrases,
            model_answer: '',
            user_transcript: snapshotNotes,
          },
        ]);
        const res = results[0];
        if (res) {
          await saveSpeakingFeedbackBatch({ [storageKey]: res });
          if (res.status !== 'missing') {
            await logAttempt({
              itemId: storageKey,
              kind: 'sp_prompt',
              topicId: topicId || 'WRITING',
              unitId,
              correct: res.status === 'natural',
              assisted: res.status === 'works_missing_target',
              answer: snapshotNotes,
              rating:
                res.status === 'natural'
                  ? 'correct'
                  : res.status === 'works_missing_target'
                  ? 'close'
                  : 'revisit',
            });
            await pushSpeakingReview(
              {
                queue_id: storageKey,
                file: 'writing-unit',
                sourceId: topicId || 'WRITING',
                kind: 'sp1',
                topic_title: topicTitle || 'Writing Unit Speaking',
                template: 'speaking_prompt',
                item_id: promptId,
                question: prompt,
                target: targetPhrases,
                cue_points: [],
                model_answer: '',
                last_status: res.status,
                saved_feedback: res,
                pushed_at: new Date().toISOString(),
              },
              { advanceToNextSrDay: true }
            );
            if (res.status === 'natural') playCorrect();
          }
          showToast('Speaking feedback ready & saved');
        }
      });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setChecking(false);
    }
  };

  const handleSave = async () => {
    stopAllVoiceRecorders();
    if (!blob && !notes.trim()) return;
    await upsertPortfolio({
      id: existing?.id ?? `speaking:${promptId}`,
      kind: 'speaking',
      promptId,
      promptText: prompt,
      topicId: topicTitle || topicId,
      unitId,
      text: notes.trim(),
      wordCount: notes.trim().split(/\s+/).filter(Boolean).length,
      audioBlob: blob ?? undefined,
      audioMime: blob?.type,
      durationSec: durationSec || existing?.durationSec || 0,
      selfNotes: savedFeedback?.verdict ? `Feedback: ${savedFeedback.verdict}` : undefined,
    });
    playCorrect();
    showToast('Speaking response saved to Portfolio');
    onSaved?.();
  };

  return (
    <div className="exercise-box">
      <div className="row-between">
        <span className="eyebrow">{eyebrow || 'Speaking prompt'}</span>
        <SpeakButton text={prompt} title="Listen to prompt" />
      </div>

      <p style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.45 }}>{prompt}</p>

      {targetPhrases.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {targetPhrases.map((tp, i) => (
            <span key={i} className="pill" style={{ fontSize: 12 }}>
              {tp}
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="card-flat" style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13 }}>
          {error}
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <VoiceRecordTranscribeButton
          label={blob ? 'Record again' : 'Record & transcribe'}
          onInterimChange={setInterim}
          onTranscriptCommit={(chunk) =>
            setNotes((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
          }
          onAudioReady={(nextBlob, dur) => {
            setBlob(nextBlob);
            setDurationSec(dur);
          }}
          onError={setError}
        />

        {blob && (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setBlob(null);
              setDurationSec(0);
            }}
          >
            <Trash2 size={14} />
            Discard audio
          </button>
        )}
      </div>

      {audioUrl && <audio controls src={audioUrl} style={{ width: '100%', height: 40 }} />}

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Transcribing: {interim}...
        </div>
      )}

      <textarea
        rows={4}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Live transcript appears here as you speak, or you can type your outline and self-feedback..."
        style={{ width: '100%', resize: 'vertical', fontSize: 14 }}
      />

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span className="muted" style={{ fontSize: 12 }}>
          {existing ? `Saved ${new Date(existing.updatedAt).toLocaleString()}` : ''}
        </span>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!notes.trim() || checking || Boolean(activeJob && !activeJob.done)}
            onClick={handleCheckWithGemini}
          >
            <Sparkles size={14} />
            {checking || (activeJob && !activeJob.done)
              ? 'Grading in background...'
              : 'Check with Gemini'}
          </button>
          <button type="button" className="primary" onClick={handleSave} disabled={!blob && !notes.trim()}>
            <Save size={14} />
            Save to Portfolio
          </button>
        </div>
      </div>

      {activeJob && (
        <BearProgressBar
          kind="speaking"
          progress={activeJob.progress}
          label={activeJob.label}
          done={activeJob.done}
        />
      )}

      {savedFeedback && (
        <SpeakingFeedbackBox
          feedback={savedFeedback}
          inReview={inReview}
          noteContext={{
            noteId: `sp-fb:${storageKey}`,
            topicId,
            title: `${topicTitle || 'Unit'} — Speaking feedback`,
            question: prompt,
          }}
          onToggleReview={() => {
            if (inReview) {
              removeSpeakingReview(storageKey);
            } else {
              pushSpeakingReview({
                queue_id: storageKey,
                file: 'writing-unit',
                sourceId: topicId || 'WRITING',
                kind: 'sp1',
                topic_title: topicTitle || 'Writing Unit Speaking',
                template: 'speaking_prompt',
                item_id: promptId,
                question: prompt,
                target: targetPhrases,
                cue_points: [],
                model_answer: '',
                last_status: savedFeedback.status,
                saved_feedback: savedFeedback,
                pushed_at: new Date().toISOString(),
              });
            }
          }}
        />
      )}
    </div>
  );
}
