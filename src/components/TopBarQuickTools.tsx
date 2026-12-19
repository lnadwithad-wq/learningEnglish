import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  getErrorCategoriesForSkill,
  type ErrorSkill,
  type NoteScope,
} from '../data/learnerDb';
import { NoteEditor } from './NoteEditor';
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
  const { upsertNote, upsertErrorLog, showToast } = useLearner();
  const [openPanel, setOpenPanel] = useState<'note' | 'error' | null>(null);

  // Quick Note state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  // Quick Error Log state
  const [errSkill, setErrSkill] = useState<ErrorSkill>(defaultSkill);
  const [errCategory, setErrCategory] = useState<string>(getErrorCategoriesForSkill(defaultSkill)[0]);
  const [problem, setProblem] = useState('');
  const [fix, setFix] = useState('');
  const [takeaway, setTakeaway] = useState('');

  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setErrSkill(defaultSkill);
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

  const categories = getErrorCategoriesForSkill(errSkill);

  return (
    <div className="topbar-quick-tools">
      <button
        type="button"
        className={`topbar-emoji-btn ${openPanel === 'note' ? 'active' : ''}`}
        onClick={() => setOpenPanel((p) => (p === 'note' ? null : 'note'))}
        title="Quick note"
        aria-label="Quick note"
        aria-expanded={openPanel === 'note'}
      >
        <span aria-hidden="true">📝</span>
      </button>

      <button
        type="button"
        className={`topbar-emoji-btn ${openPanel === 'error' ? 'active' : ''}`}
        onClick={() => setOpenPanel((p) => (p === 'error' ? null : 'error'))}
        title="Log an error"
        aria-label="Log an error"
        aria-expanded={openPanel === 'error'}
      >
        <span aria-hidden="true">🩹</span>
      </button>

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
                <span aria-hidden="true" style={{ fontSize: 16 }}>
                  📝
                </span>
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
                <span aria-hidden="true" style={{ fontSize: 16 }}>
                  🩹
                </span>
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
