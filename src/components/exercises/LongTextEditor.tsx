/**
 * LongTextEditor.tsx
 *
 * Clean writing workspace for paragraphs, craft tasks, and full essays.
 * Inflection- and window-aware matcher detects suggested language in real time as
 * you type (e.g., "devoting more public resources to" matches "devote resources to"),
 * turns the chip sage green immediately, and advances those context IDs to Stage 05
 * ("Observed in production") on save.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Save, Sparkles } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import type { LanguageItem } from '../../types/curriculum';
import { gradeWritingParagraph } from '../../utils/writingGrader';
import { WritingParagraphFeedbackBox } from '../WritingFeedbackBox';
import { BearProgressBar } from '../BearProgressBar';
import { playCorrect } from '../../utils/soundEngine';
import { DictateButton, stopAllDictation } from '../DictateButton';

interface LongTextEditorProps {
  promptId: string;
  topicId?: string;
  unitId?: string;
  eyebrow?: string;
  operation?: string;
  prompt: string;
  extraGuidance?: string;
  suggestedLanguage?: LanguageItem[];
  onSaved?: () => void;
}

const IRREGULAR_LEMMAS: Record<string, string> = {
  is: 'be', am: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  has: 'have', had: 'have', having: 'have',
  does: 'do', did: 'do', done: 'do', doing: 'do',
  took: 'take', taken: 'take', taking: 'take',
  made: 'make', making: 'make',
  bore: 'bear', borne: 'bear', bearing: 'bear',
  brought: 'bring', bringing: 'bring',
  drew: 'draw', drawn: 'draw', drawing: 'draw',
  came: 'come', coming: 'come',
  got: 'get', gotten: 'get', getting: 'get',
  gave: 'give', given: 'give', giving: 'give',
  went: 'go', gone: 'go', going: 'go',
  held: 'hold', holding: 'hold',
  kept: 'keep', keeping: 'keep',
  left: 'leave', leaving: 'leave',
  led: 'lead', leading: 'lead',
  paid: 'pay', paying: 'pay',
  putting: 'put',
  ran: 'run', running: 'run',
  saw: 'see', seen: 'see', seeing: 'see',
  setting: 'set',
  stood: 'stand', standing: 'stand',
  struck: 'strike', striking: 'strike',
  told: 'tell', telling: 'tell',
  thought: 'think', thinking: 'think',
  underwent: 'undergo', undergone: 'undergo', undergoing: 'undergo',
  withstood: 'withstand',
  wrote: 'write', written: 'write', writing: 'write',
  fell: 'fall', fallen: 'fall',
  rose: 'rise', risen: 'rise', rising: 'rise',
  grew: 'grow', grown: 'grow',
  built: 'build',
  spent: 'spend',
  sent: 'send',
  lost: 'lose', losing: 'lose',
  found: 'find',
  meant: 'mean',
  sought: 'seek',
  cast: 'cast',
  cut: 'cut', cutting: 'cut',
};

const PLACEHOLDER_WORDS = new Set([
  'x', 'y', 'z', 'sth', 'sb', 'something', 'someone', "one's", 'oneself',
]);

function normalizeWord(w: string): string {
  const lower = w.toLowerCase().replace(/^['-]+|['-]+$/g, '');
  if (!lower) return '';
  if (IRREGULAR_LEMMAS[lower]) return IRREGULAR_LEMMAS[lower];
  return lower;
}

function stemWord(w: string): string {
  const base = normalizeWord(w);
  if (base.length <= 3) return base;
  if (base.endsWith('ies') && base.length > 4) return base.slice(0, -3) + 'y';
  if (base.endsWith('ied') && base.length > 4) return base.slice(0, -3) + 'y';
  if (base.endsWith('ing') && base.length > 5) {
    let s = base.slice(0, -3);
    if (s.length >= 3 && s[s.length - 1] === s[s.length - 2]) s = s.slice(0, -1);
    return s;
  }
  if (base.endsWith('ed') && base.length > 4) {
    let s = base.slice(0, -2);
    if (s.length >= 3 && s[s.length - 1] === s[s.length - 2]) s = s.slice(0, -1);
    return s;
  }
  if (base.endsWith('es') && base.length > 4) return base.slice(0, -2);
  if (base.endsWith('s') && !base.endsWith('ss') && base.length > 3) return base.slice(0, -1);
  return base;
}

function wordsMatch(draftWord: string, targetWord: string): boolean {
  const dw = normalizeWord(draftWord);
  const tw = normalizeWord(targetWord);
  if (!dw || !tw) return false;
  if (dw === tw) return true;
  const ds = stemWord(dw);
  const ts = stemWord(tw);
  if (ds === ts) return true;
  // Handle silent-e drop (e.g. devote -> devot vs devoting -> devot, justify -> justif)
  if (tw.endsWith('e') && ds === tw.slice(0, -1)) return true;
  if (dw.endsWith('e') && ts === dw.slice(0, -1)) return true;
  return false;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .match(/[a-z0-9'-]+/g) ?? [];
}

export function phraseUsedInText(text: string, target: string): boolean {
  if (!text.trim() || !target.trim()) return false;

  // Strip leading optional article/copula ("a ", "an ", "the ", "be ") and placeholder tokens
  const cleanedTarget = target
    .replace(/^(a|an|the|be)\s+/i, '')
    .trim();

  const targetTokens = tokenize(cleanedTarget).filter((w) => !PLACEHOLDER_WORDS.has(w));
  if (targetTokens.length === 0) return false;

  const draftTokens = tokenize(text);
  if (draftTokens.length < targetTokens.length) return false;

  // Single-word target
  if (targetTokens.length === 1) {
    return draftTokens.some((dw) => wordsMatch(dw, targetTokens[0]));
  }

  // Multi-word target: ordered match allowing up to 3 intervening modifiers/objects between tokens
  const MAX_GAP = 4;
  for (let start = 0; start < draftTokens.length; start++) {
    if (!wordsMatch(draftTokens[start], targetTokens[0])) continue;
    let cursor = start;
    let matchedAll = true;
    for (let ti = 1; ti < targetTokens.length; ti++) {
      let foundAt = -1;
      const limit = Math.min(draftTokens.length - 1, cursor + MAX_GAP);
      for (let j = cursor + 1; j <= limit; j++) {
        if (wordsMatch(draftTokens[j], targetTokens[ti])) {
          foundAt = j;
          break;
        }
      }
      if (foundAt === -1) {
        matchedAll = false;
        break;
      }
      cursor = foundAt;
    }
    if (matchedAll) return true;
  }

  return false;
}

export function LongTextEditor({
  promptId,
  topicId,
  unitId,
  eyebrow,
  operation,
  prompt,
  extraGuidance,
  suggestedLanguage = [],
  onSaved,
}: LongTextEditorProps) {
  const {
    snapshot,
    upsertPortfolio,
    markMastery,
    saveWritingParagraphFeedback,
    saveWritingGradingNote,
    saveWritingDraft,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();
  const existing = snapshot.portfolio.find((p) => p.promptId === promptId && p.kind === 'writing');
  const savedFeedback = snapshot.writingParagraphFeedback?.[promptId];
  const jobId = `wr-para:${promptId}`;
  const activeJob = activeGradingJobs.find((j) => j.id === jobId);
  const draftKey = `writing:${promptId}`;
  const lsDraftKey = `mandy_draft:${draftKey}`;
  const lsNoteKey = `mandy_draft_note:${draftKey}`;

  const readInitialDraft = () => {
    try {
      const local = localStorage.getItem(lsDraftKey);
      if (local !== null && local.length > 0) return local;
    } catch {
      // ignore
    }
    const idb = snapshot.writingDrafts?.[draftKey];
    if (idb && idb.length > 0) return idb;
    return existing?.text ?? '';
  };

  const readInitialNotes = () => {
    try {
      const local = localStorage.getItem(lsNoteKey);
      if (local !== null && local.length > 0) return local;
    } catch {
      // ignore
    }
    return snapshot.writingGradingNotes?.[promptId] ?? existing?.selfNotes ?? '';
  };

  const [text, setText] = useState(readInitialDraft);
  const [gradingNotes, setGradingNotes] = useState(readInitialNotes);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null);
  const [interim, setInterim] = useState('');
  const [grading, setGrading] = useState(false);
  const [gradeErr, setGradeErr] = useState<string | null>(null);

  const latestTextRef = useRef(text);
  latestTextRef.current = text;
  const latestNotesRef = useRef(gradingNotes);
  latestNotesRef.current = gradingNotes;

  // Reload draft cleanly if promptId changes without remounting
  useEffect(() => {
    setText(readInitialDraft());
    setGradingNotes(readInitialNotes());
    setLastAutoSavedAt(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptId]);

  // Instant localStorage save + debounced (<1s) IndexedDB save on every change
  useEffect(() => {
    try {
      if (text.length > 0) localStorage.setItem(lsDraftKey, text);
      else localStorage.removeItem(lsDraftKey);
    } catch {
      // ignore
    }
    const timer = window.setTimeout(() => {
      saveWritingDraft(draftKey, text);
      if (text.trim().length > 0) setLastAutoSavedAt(Date.now());
    }, 650);
    return () => window.clearTimeout(timer);
  }, [text, draftKey, lsDraftKey, saveWritingDraft]);

  // Continuous auto-save for grading notes too
  useEffect(() => {
    try {
      if (gradingNotes.length > 0) localStorage.setItem(lsNoteKey, gradingNotes);
      else localStorage.removeItem(lsNoteKey);
    } catch {
      // ignore
    }
    const timer = window.setTimeout(() => {
      if ((snapshot.writingGradingNotes?.[promptId] ?? '') !== gradingNotes) {
        saveWritingGradingNote(promptId, gradingNotes);
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [gradingNotes, lsNoteKey, promptId, saveWritingGradingNote, snapshot.writingGradingNotes]);

  // Flush immediately to IndexedDB on unmount or browser tab hide/unload
  useEffect(() => {
    const flushNow = () => {
      try {
        if (latestTextRef.current.length > 0) {
          localStorage.setItem(lsDraftKey, latestTextRef.current);
        }
        if (latestNotesRef.current.length > 0) {
          localStorage.setItem(lsNoteKey, latestNotesRef.current);
        }
      } catch {
        // ignore
      }
      saveWritingDraft(draftKey, latestTextRef.current);
    };
    window.addEventListener('beforeunload', flushNow);
    return () => {
      window.removeEventListener('beforeunload', flushNow);
      flushNow();
    };
  }, [draftKey, lsDraftKey, lsNoteKey, saveWritingDraft]);

  const wordCount = useMemo(
    () => text.trim().split(/\s+/).filter(Boolean).length,
    [text]
  );

  const usedItems = useMemo(
    () => suggestedLanguage.filter((l) => phraseUsedInText(text, l.target)),
    [suggestedLanguage, text]
  );

  const handleGrade = async () => {
    stopAllDictation();
    if (!text.trim()) return;
    setGrading(true);
    setGradeErr(null);
    const draftText = text;
    try {
      await runGradingJob(jobId, 'writing', 'Grading paragraph...', async () => {
        const result = await gradeWritingParagraph({
          prompt,
          operation,
          extra_guidance: extraGuidance,
          suggested_language: suggestedLanguage.map((s) => s.target),
          user_draft: draftText,
        });
        await saveWritingParagraphFeedback(promptId, result);
        if (result.status === 'strong') playCorrect();
        showToast('Writing feedback ready');
      });
    } catch (e) {
      setGradeErr(String(e instanceof Error ? e.message : e));
    } finally {
      setGrading(false);
    }
  };

  const handleSave = async () => {
    stopAllDictation();
    if (!text.trim()) return;
    await saveWritingGradingNote(promptId, gradingNotes);
    await upsertPortfolio({
      id: existing?.id ?? `writing:${promptId}`,
      kind: 'writing',
      promptId,
      promptText: prompt,
      topicId,
      unitId,
      text: text.trim(),
      wordCount,
      usedLanguageIds: usedItems.map((i) => i.id),
      selfNotes: gradingNotes.trim() || undefined,
    });

    if (topicId && unitId) {
      for (const item of usedItems) {
        await markMastery({
          contextId: item.id,
          topicId,
          unitId,
          target: item.target,
          meaning: item.meaning,
          minStage: 5,
          outcome: 'correct',
        });
      }
    }

    playCorrect();
    showToast('Saved to Portfolio');
    onSaved?.();
  };

  return (
    <div className="exercise-box">
      <div className="row-between">
        <div className="row">
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          {operation && <span className="pill pill-peach">{operation}</span>}
        </div>
        <div className="row" style={{ gap: 8 }}>
          {lastAutoSavedAt && (
            <span
              className="pill pill-green"
              style={{ fontSize: 11, padding: '2px 8px' }}
              title={`Auto-saved at ${new Date(lastAutoSavedAt).toLocaleTimeString()}`}
            >
              Saved
            </span>
          )}
          <span className="muted" style={{ fontSize: 12.5 }}>
            {wordCount} words
          </span>
        </div>
      </div>

      <p style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.45 }}>{prompt}</p>

      {extraGuidance && (
        <div className="card-flat" style={{ padding: '9px 12px', fontSize: 13.5, background: 'var(--ivory)' }}>
          {extraGuidance}
        </div>
      )}

      {suggestedLanguage.length > 0 && (
        <div className="stack-sm">
          <div className="eyebrow" style={{ fontSize: 10 }}>
            Suggested language
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {suggestedLanguage.map((item) => {
              const used = usedItems.some((u) => u.id === item.id);
              return (
                <span
                  key={item.id}
                  className={`pill ${used ? 'pill-green' : ''}`}
                  style={{ transition: 'background 0.2s ease, color 0.2s ease' }}
                  title={item.meaning}
                >
                  {item.target}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <textarea
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          saveWritingDraft(draftKey, text);
          if (text.trim()) setLastAutoSavedAt(Date.now());
        }}
        placeholder="Write or dictate your response here..."
        style={{ width: '100%', resize: 'vertical', lineHeight: 1.65 }}
      />

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Hearing: {interim}...
        </div>
      )}

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <DictateButton
            onInterimChange={setInterim}
            onTranscriptCommit={(chunk) =>
              setText((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
            }
          />
          <span className="muted" style={{ fontSize: 12 }}>
            {existing ? `Saved ${new Date(existing.updatedAt).toLocaleString()}` : ''}
          </span>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!text.trim() || grading || Boolean(activeJob && !activeJob.done)}
            onClick={handleGrade}
          >
            <Sparkles size={14} />
            {grading || (activeJob && !activeJob.done)
              ? 'Grading in background...'
              : 'Grade with Gemini'}
          </button>
          <button type="button" className="primary" onClick={handleSave} disabled={!text.trim()}>
            <Save size={14} />
            Save to Portfolio
          </button>
        </div>
      </div>

      {activeJob && (
        <BearProgressBar
          kind="writing"
          progress={activeJob.progress}
          label={activeJob.label}
          done={activeJob.done}
        />
      )}

      {gradeErr && (
        <div className="card-flat" style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13 }}>
          {gradeErr}
        </div>
      )}

      {savedFeedback && (
        <WritingParagraphFeedbackBox
          feedback={savedFeedback}
          noteContext={{
            noteId: `wr-para-fb:${promptId}`,
            topicId,
            unitId,
            title: `${operation || eyebrow || 'Writing'} — Gemini feedback`,
            prompt,
          }}
        />
      )}

      {/* Personal Grading Notes right on each writing card */}
      <div className="stack-xs" style={{ marginTop: 4 }}>
        <div className="row-between">
          <span className="eyebrow" style={{ fontSize: 10 }}>
            My grading notes
          </span>
          <span className="muted" style={{ fontSize: 11.5 }}>
            Auto-saved on blur & included in Portfolio
          </span>
        </div>
        <textarea
          rows={2}
          value={gradingNotes}
          onChange={(e) => setGradingNotes(e.target.value)}
          onBlur={() => saveWritingGradingNote(promptId, gradingNotes)}
          placeholder="Add your own self-critique, revision checklist, or takeaway notes for this piece..."
          style={{
            width: '100%',
            resize: 'vertical',
            fontSize: 13.5,
            background: 'rgba(255, 253, 249, 0.88)',
          }}
        />
      </div>
    </div>
  );
}
