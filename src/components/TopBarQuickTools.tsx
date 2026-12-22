import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, BookPlus, NotebookPen, Plus, Sparkles, X } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  getErrorCategoriesForSkill,
  type CustomVocabEntry,
  type ErrorSkill,
  type NoteScope,
} from '../data/learnerDb';
import { NoteEditor } from './NoteEditor';
import { SpeakButton } from './SpeakButton';
import { BearProgressBar } from './BearProgressBar';
import { generateLexicalEntry } from '../utils/vocabGenerator';
import { playCorrect } from '../utils/soundEngine';

interface TopBarQuickToolsProps {
  defaultSkill: ErrorSkill;
  topicId?: string;
  unitId?: string;
  contextLabel?: string;
  noteScope: NoteScope;
  /** Optional callback when a quick note is saved (e.g., auto-marking Understand) */
  onNoteSaved?: () => void;
}

export function TopBarQuickTools({
  defaultSkill,
  topicId,
  unitId,
  contextLabel,
  noteScope,
  onNoteSaved,
}: TopBarQuickToolsProps) {
  const {
    upsertNote,
    upsertErrorLog,
    upsertCustomVocab,
    updateCustomVocabNote,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();
  const [openPanel, setOpenPanel] = useState<'vocab' | 'note' | 'error' | null>(null);

  // Quick Note state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  // Quick Error Log state
  const [errSkill, setErrSkill] = useState<ErrorSkill>(defaultSkill);
  const [errCategory, setErrCategory] = useState<string>(getErrorCategoriesForSkill(defaultSkill)[0]);
  const [problem, setProblem] = useState('');
  const [fix, setFix] = useState('');
  const [takeaway, setTakeaway] = useState('');

  // Quick New Vocabulary Generator state
  const [vocabSkill, setVocabSkill] = useState<ErrorSkill>(defaultSkill);
  const [vocabInput, setVocabInput] = useState('');
  const [vocabNote, setVocabNote] = useState('');
  const [generatingVocab, setGeneratingVocab] = useState(false);
  const [vocabError, setVocabError] = useState<string | null>(null);
  const [generatedCard, setGeneratedCard] = useState<CustomVocabEntry | null>(null);

  const vocabJobId = `gen-vocab:topbar:${vocabSkill}`;
  const activeVocabJob = activeGradingJobs.find((j) => j.id === vocabJobId);

  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setErrSkill(defaultSkill);
    setVocabSkill(defaultSkill);
    const cats = getErrorCategoriesForSkill(defaultSkill);
    setErrCategory((prev) => (cats.includes(prev) ? prev : cats[0]));
  }, [defaultSkill]);

  useEffect(() => {
    if (!openPanel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openPanel]);

  const handleSelectSkill = (skill: ErrorSkill) => {
    setErrSkill(skill);
    const cats = getErrorCategoriesForSkill(skill);
    if (!cats.includes(errCategory)) {
      setErrCategory(cats[0]);
    }
  };

  const handleSaveNote = async () => {
    if (!noteBody.trim()) return;
    const now = Date.now();
    await upsertNote({
      id: `${noteScope}:quick:${topicId || 'item'}:${now}`,
      scope: noteScope,
      title:
        noteTitle.trim() ||
        contextLabel ||
        (defaultSkill === 'speaking' ? 'Speaking note' : 'Unit note'),
      topicId,
      unitId,
      content: noteBody.trim(),
    });
    setNoteTitle('');
    setNoteBody('');
    playCorrect();
    showToast('Saved to Notebook');
    onNoteSaved?.();
    setOpenPanel(null);
  };

  const handleSaveError = async () => {
    if (!problem.trim() && !fix.trim()) return;
    const now = Date.now();
    await upsertErrorLog({
      id: `err:${now}:${Math.random().toString(36).slice(2, 6)}`,
      skill: errSkill,
      category: errCategory,
      problem: problem.trim(),
      fix: fix.trim(),
      takeaway: takeaway.trim(),
      topicId,
      unitId,
      contextLabel,
    });
    setProblem('');
    setFix('');
    setTakeaway('');
    playCorrect();
    showToast('Saved to Error Log');
    setOpenPanel(null);
  };

  const handleGenerateVocab = async () => {
    const query = vocabInput.trim();
    if (!query || generatingVocab) return;
    setGeneratingVocab(true);
    setVocabError(null);
    const noteSnapshot = vocabNote.trim();
    const targetSkill = vocabSkill;
    try {
      const saved = await runGradingJob(
        vocabJobId,
        targetSkill,
        `Generating "${query}"...`,
        async () => {
          const gen = await generateLexicalEntry(query);
          const slug = gen.term.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
          const id = `cv:${slug}:${Date.now()}`;
          const record = await upsertCustomVocab({
            id,
            term: gen.term,
            phonetic: gen.phonetic,
            senses: gen.senses,
            personalNote: noteSnapshot,
            skill: targetSkill,
            topicId,
            unitId,
            contextLabel,
          });
          playCorrect();
          showToast(
            `Saved "${gen.term}" to ${targetSkill === 'speaking' ? 'Speaking' : 'Writing'} vocabulary & Review`
          );
          return record;
        }
      );
      setGeneratedCard(saved);
      setVocabNote(saved.personalNote);
    } catch (e) {
      setVocabError(String(e instanceof Error ? e.message : e));
    } finally {
      setGeneratingVocab(false);
    }
  };

  const handleResetVocabForm = () => {
    setVocabInput('');
    setVocabNote('');
    setVocabError(null);
    setGeneratedCard(null);
  };

  const categories = getErrorCategoriesForSkill(errSkill);

  return (
    <div className="topbar-quick-tools">
      <button
        type="button"
        className={`topbar-emoji-btn ${openPanel === 'vocab' ? 'active' : ''}`}
        onClick={() => setOpenPanel((p) => (p === 'vocab' ? null : 'vocab'))}
        title="New vocabulary"
        aria-label="New vocabulary"
        aria-expanded={openPanel === 'vocab'}
      >
        <BookPlus size={16} />
      </button>

      <button
        type="button"
        className={`topbar-emoji-btn ${openPanel === 'note' ? 'active' : ''}`}
        onClick={() => setOpenPanel((p) => (p === 'note' ? null : 'note'))}
        title="Quick note"
        aria-label="Quick note"
        aria-expanded={openPanel === 'note'}
      >
        <NotebookPen size={16} />
      </button>

      <button
        type="button"
        className={`topbar-emoji-btn ${openPanel === 'error' ? 'active' : ''}`}
        onClick={() => setOpenPanel((p) => (p === 'error' ? null : 'error'))}
        title="Log an error"
        aria-label="Log an error"
        aria-expanded={openPanel === 'error'}
      >
        <AlertCircle size={16} />
      </button>

      {openPanel === 'vocab' &&
        createPortal(
          <div
            ref={panelRef}
            className={`topbar-popover ${
              vocabSkill === 'speaking' ? 'surface-speaking' : 'surface-writing'
            }`}
            style={{ width: 'min(480px, calc(100vw - 28px))', maxHeight: 'calc(100vh - 88px)', overflowY: 'auto' }}
            role="dialog"
            aria-label="New vocabulary"
          >
            <div className="topbar-popover-head">
              <div className="row" style={{ gap: 8 }}>
                <BookPlus size={16} />
                <strong>New vocabulary</strong>
              </div>
              <button
                type="button"
                className="ghost"
                style={{ padding: '4px 6px' }}
                onClick={() => setOpenPanel(null)}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            <div className="row-between" style={{ gap: 8, flexWrap: 'wrap', marginTop: -2 }}>
              <div className="segmented" style={{ width: 'fit-content' }}>
                <button
                  type="button"
                  className={vocabSkill === 'writing' ? 'active' : ''}
                  onClick={() => setVocabSkill('writing')}
                >
                  Writing
                </button>
                <button
                  type="button"
                  className={vocabSkill === 'speaking' ? 'active' : ''}
                  onClick={() => setVocabSkill('speaking')}
                >
                  Speaking
                </button>
              </div>
              {contextLabel && (
                <div className="muted" style={{ fontSize: 12 }}>
                  {contextLabel}
                </div>
              )}
            </div>

            <div className="stack-xs">
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Enter your new lexical item
              </div>
              <div className="row" style={{ gap: 8 }}>
                <input
                  type="text"
                  value={vocabInput}
                  onChange={(e) => setVocabInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && vocabInput.trim() && !generatingVocab) {
                      e.preventDefault();
                      handleGenerateVocab();
                    }
                  }}
                  placeholder="Word, phrasal verb, idiom, or collocation..."
                  style={{ flex: 1 }}
                  autoFocus
                />
                <button
                  type="button"
                  className="primary"
                  disabled={!vocabInput.trim() || generatingVocab || Boolean(activeVocabJob && !activeVocabJob.done)}
                  onClick={handleGenerateVocab}
                >
                  <Sparkles size={14} />
                  {generatingVocab || (activeVocabJob && !activeVocabJob.done)
                    ? 'Generating...'
                    : 'Generate'}
                </button>
              </div>
            </div>

            {activeVocabJob && (
              <BearProgressBar
                kind={vocabSkill}
                progress={activeVocabJob.progress}
                label={activeVocabJob.label}
                done={activeVocabJob.done}
              />
            )}

            {vocabError && (
              <div
                className="card-flat"
                style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13 }}
              >
                {vocabError}
              </div>
            )}

            {generatedCard && (
              <div
                className="card-flat stack-sm"
                style={{
                  background: 'rgba(255, 253, 249, 0.92)',
                  padding: '12px 14px',
                  border: '1px solid rgba(62,39,35,0.1)',
                }}
              >
                <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 17 }}>{generatedCard.term}</strong>
                    {generatedCard.phonetic && (
                      <span className="muted" style={{ fontSize: 13 }}>
                        {generatedCard.phonetic}
                      </span>
                    )}
                    <SpeakButton text={generatedCard.term} title="Listen to pronunciation" />
                  </div>
                  <span className="pill pill-green" style={{ fontSize: 11 }}>
                    Saved & in Review
                  </span>
                </div>

                <div className="stack-sm">
                  {generatedCard.senses.map((sense, i) => (
                    <div
                      key={i}
                      className="stack-xs"
                      style={{
                        paddingTop: i > 0 ? 8 : 0,
                        borderTop: i > 0 ? '1px solid var(--divider)' : 'none',
                      }}
                    >
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <span className="pill pill-peach" style={{ fontSize: 11 }}>
                          {sense.part_of_speech}
                        </span>
                        <span className="pill" style={{ fontSize: 11 }}>
                          {sense.register}
                        </span>
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 500, lineHeight: 1.45 }}>
                        {sense.meaning}
                      </div>
                      <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                        <div className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, flex: 1 }}>
                          "{sense.example}"
                        </div>
                        <SpeakButton text={sense.example} title="Listen to example" />
                      </div>
                      {sense.collocations.length > 0 && (
                        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                          {sense.collocations.map((col, ci) => (
                            <span key={ci} className="pill" style={{ fontSize: 11 }}>
                              {col}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="stack-xs">
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Personal note
              </div>
              <NoteEditor
                value={vocabNote}
                onChange={(val) => {
                  setVocabNote(val);
                  if (generatedCard) {
                    setGeneratedCard((prev) => (prev ? { ...prev, personalNote: val } : prev));
                    updateCustomVocabNote(generatedCard.id, val);
                  }
                }}
                placeholder="Add your own cue, comparison, or memory hook (auto-saves with the card)..."
                rows={2}
              />
            </div>

            <div className="row-between" style={{ gap: 8 }}>
              {generatedCard ? (
                <button type="button" className="ghost" onClick={handleResetVocabForm}>
                  <Plus size={14} />
                  Add another
                </button>
              ) : (
                <span className="muted" style={{ fontSize: 11.5 }}>
                  Auto-saves to {vocabSkill === 'speaking' ? 'Speaking' : 'Writing'} Resources, Inventory & Review
                </span>
              )}
              <button type="button" className="ghost" onClick={() => setOpenPanel(null)}>
                Done
              </button>
            </div>
          </div>,
          document.body
        )}

      {openPanel === 'note' &&
        createPortal(
          <div
            ref={panelRef}
            className={`topbar-popover ${
              defaultSkill === 'speaking' ? 'surface-speaking' : 'surface-writing'
            }`}
            role="dialog"
            aria-label="Quick note"
          >
            <div className="topbar-popover-head">
              <div className="row" style={{ gap: 8 }}>
                <NotebookPen size={16} />
                <strong>Quick note</strong>
              </div>
              <button
                type="button"
                className="ghost"
                style={{ padding: '4px 6px' }}
                onClick={() => setOpenPanel(null)}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            {contextLabel && (
              <div className="muted" style={{ fontSize: 12, marginTop: -4 }}>
                {contextLabel}
              </div>
            )}

            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Title (optional)..."
              style={{ width: '100%' }}
            />

            <NoteEditor
              value={noteBody}
              onChange={setNoteBody}
              placeholder="Write a quick note, pronunciation cue, or example..."
              rows={4}
              autoFocus
            />

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="ghost" onClick={() => setOpenPanel(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={!noteBody.trim()}
                onClick={handleSaveNote}
              >
                Save note
              </button>
            </div>
          </div>,
          document.body
        )}

      {openPanel === 'error' &&
        createPortal(
          <div
            ref={panelRef}
            className={`topbar-popover ${
              errSkill === 'speaking' ? 'surface-speaking' : 'surface-writing'
            }`}
            role="dialog"
            aria-label="Error log"
          >
            <div className="topbar-popover-head">
              <div className="row" style={{ gap: 8 }}>
                <AlertCircle size={16} />
                <strong>Error Log</strong>
              </div>
              <button
                type="button"
                className="ghost"
                style={{ padding: '4px 6px' }}
                onClick={() => setOpenPanel(null)}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            {contextLabel && (
              <div className="muted" style={{ fontSize: 12, marginTop: -4 }}>
                {contextLabel}
              </div>
            )}

            <div className="stack-xs">
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Skill
              </div>
              <div className="segmented" style={{ width: 'fit-content' }}>
                <button
                  type="button"
                  className={errSkill === 'writing' ? 'active' : ''}
                  onClick={() => handleSelectSkill('writing')}
                >
                  Writing
                </button>
                <button
                  type="button"
                  className={errSkill === 'speaking' ? 'active' : ''}
                  onClick={() => handleSelectSkill('speaking')}
                >
                  Speaking
                </button>
              </div>
            </div>

            <div className="stack-xs">
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Category
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className="pill"
                    style={{
                      cursor: 'pointer',
                      border:
                        errCategory === cat
                          ? '1px solid var(--espresso)'
                          : '1px solid rgba(62,39,35,0.14)',
                      background: errCategory === cat ? 'var(--espresso)' : 'rgba(255,255,255,0.9)',
                      color: errCategory === cat ? 'var(--petal)' : 'var(--espresso)',
                    }}
                    onClick={() => setErrCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="stack-xs">
              <div>
                <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
                  The problem
                </div>
                <textarea
                  rows={2}
                  value={problem}
                  onChange={(e) => setProblem(e.target.value)}
                  placeholder="What went wrong or sounded unnatural..."
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
                  The fix
                </div>
                <textarea
                  rows={2}
                  value={fix}
                  onChange={(e) => setFix(e.target.value)}
                  placeholder="The cleaner, natural phrasing..."
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
                  The takeaway
                </div>
                <input
                  type="text"
                  value={takeaway}
                  onChange={(e) => setTakeaway(e.target.value)}
                  placeholder="Rule or habit to remember next time..."
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="ghost" onClick={() => setOpenPanel(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={!problem.trim() && !fix.trim()}
                onClick={handleSaveError}
              >
                Save error
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
