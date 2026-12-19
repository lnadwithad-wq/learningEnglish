import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  ERROR_CATEGORIES_SPEAKING,
  ERROR_CATEGORIES_WRITING,
  getErrorCategoriesForSkill,
  type ErrorLogEntry,
  type ErrorSkill,
} from '../data/learnerDb';
import { SpeakButton } from '../components/SpeakButton';
import { playCorrect } from '../utils/soundEngine';

function formatDateTime(ts: number): string {
  const dt = new Date(ts);
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ErrorLogPage() {
  const { snapshot, upsertErrorLog, removeErrorLog, showToast } = useLearner();

  // Filters
  const [skillFilter, setSkillFilter] = useState<'all' | ErrorSkill>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [query, setQuery] = useState('');

  // Composer state
  const [skill, setSkill] = useState<ErrorSkill>('writing');
  const [category, setCategory] = useState<string>(getErrorCategoriesForSkill('writing')[0]);
  const [problem, setProblem] = useState('');
  const [fix, setFix] = useState('');
  const [takeaway, setTakeaway] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSkill, setEditSkill] = useState<ErrorSkill>('writing');
  const [editCategory, setEditCategory] = useState<string>('GRA');
  const [editProblem, setEditProblem] = useState('');
  const [editFix, setEditFix] = useState('');
  const [editTakeaway, setEditTakeaway] = useState('');

  const composerCategories = getErrorCategoriesForSkill(skill);

  const filterCategories = useMemo(() => {
    if (skillFilter === 'writing') return [...ERROR_CATEGORIES_WRITING];
    if (skillFilter === 'speaking') return [...ERROR_CATEGORIES_SPEAKING];
    return Array.from(new Set([...ERROR_CATEGORIES_WRITING, ...ERROR_CATEGORIES_SPEAKING]));
  }, [skillFilter]);

  const handleSelectComposerSkill = (next: ErrorSkill) => {
    setSkill(next);
    const cats = getErrorCategoriesForSkill(next);
    if (!cats.includes(category)) setCategory(cats[0]);
  };

  const handleCreate = async () => {
    if (!problem.trim() && !fix.trim()) return;
    const now = Date.now();
    await upsertErrorLog({
      id: `err:${now}:${Math.random().toString(36).slice(2, 6)}`,
      skill,
      category,
      problem: problem.trim(),
      fix: fix.trim(),
      takeaway: takeaway.trim(),
    });
    setProblem('');
    setFix('');
    setTakeaway('');
    playCorrect();
    showToast('Saved to Error Log');
  };

  const startEdit = (entry: ErrorLogEntry) => {
    setEditingId(entry.id);
    setEditSkill(entry.skill);
    setEditCategory(entry.category);
    setEditProblem(entry.problem);
    setEditFix(entry.fix);
    setEditTakeaway(entry.takeaway);
  };

  const handleSaveEdit = async (entry: ErrorLogEntry) => {
    if (!editProblem.trim() && !editFix.trim()) return;
    await upsertErrorLog({
      ...entry,
      skill: editSkill,
      category: editCategory,
      problem: editProblem.trim(),
      fix: editFix.trim(),
      takeaway: editTakeaway.trim(),
    });
    setEditingId(null);
    playCorrect();
    showToast('Error log updated');
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshot.errorLogs.filter((entry) => {
      if (skillFilter !== 'all' && entry.skill !== skillFilter) return false;
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        entry.problem.toLowerCase().includes(q) ||
        entry.fix.toLowerCase().includes(q) ||
        entry.takeaway.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        (entry.contextLabel || '').toLowerCase().includes(q)
      );
    });
  }, [snapshot.errorLogs, skillFilter, categoryFilter, query]);

  return (
    <div className="page-content stack-lg error-log-page">
      <div className="row-between">
        <div className="row" style={{ gap: 10 }}>
          <span aria-hidden="true" style={{ fontSize: 24 }}>
            🩹
          </span>
          <h1>Error Log</h1>
        </div>
        <div className="segmented">
          {(['all', 'writing', 'speaking'] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={skillFilter === s ? 'active' : ''}
              onClick={() => {
                setSkillFilter(s);
                setCategoryFilter('all');
              }}
            >
              {s === 'all' ? 'All' : s === 'writing' ? 'Writing' : 'Speaking'}
            </button>
          ))}
        </div>
      </div>

      {/* Composer Card */}
      <section
        className={`card ${skill === 'speaking' ? 'surface-speaking' : 'surface-writing'} stack-sm`}
      >
        <div className="row-between">
          <div className="eyebrow">Log a new error</div>
          <div className="segmented">
            <button
              type="button"
              className={skill === 'writing' ? 'active' : ''}
              onClick={() => handleSelectComposerSkill('writing')}
            >
              Writing
            </button>
            <button
              type="button"
              className={skill === 'speaking' ? 'active' : ''}
              onClick={() => handleSelectComposerSkill('speaking')}
            >
              Speaking
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {composerCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              className="pill"
              style={{
                cursor: 'pointer',
                border:
                  category === cat
                    ? '1px solid var(--espresso)'
                    : '1px solid rgba(62,39,35,0.14)',
                background: category === cat ? 'var(--espresso)' : 'rgba(255,255,255,0.9)',
                color: category === cat ? 'var(--petal)' : 'var(--espresso)',
              }}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="two-col" style={{ gap: 12 }}>
          <div>
            <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
              The problem
            </div>
            <textarea
              rows={3}
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
              placeholder="Write the exact mistake, awkward phrasing, or slip..."
            />
          </div>
          <div>
            <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
              The fix
            </div>
            <textarea
              rows={3}
              value={fix}
              onChange={(e) => setFix(e.target.value)}
              placeholder="Write the natural, accurate correction..."
            />
          </div>
        </div>

        <div>
          <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
            The takeaway
          </div>
          <input
            type="text"
            value={takeaway}
            onChange={(e) => setTakeaway(e.target.value)}
            placeholder="Pattern, rule, or habit to carry forward..."
          />
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="primary"
            disabled={!problem.trim() && !fix.trim()}
            onClick={handleCreate}
          >
            <Plus size={14} /> Log error
          </button>
        </div>
      </section>

      {/* Filter & search bar */}
      <div className="stack-xs">
        <div style={{ position: 'relative', maxWidth: 420 }}>
          <Search
            size={15}
            style={{
              position: 'absolute',
              left: 13,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--muted)',
            }}
          />
          <input
            type="text"
            style={{ paddingLeft: 36 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search errors, fixes, takeaways..."
          />
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="pill"
            style={{
              cursor: 'pointer',
              background: categoryFilter === 'all' ? 'var(--espresso)' : 'rgba(255,255,255,0.9)',
              color: categoryFilter === 'all' ? 'var(--petal)' : 'var(--espresso)',
              border: '1px solid rgba(62,39,35,0.14)',
            }}
            onClick={() => setCategoryFilter('all')}
          >
            All categories
          </button>
          {filterCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              className="pill"
              style={{
                cursor: 'pointer',
                background: categoryFilter === cat ? 'var(--espresso)' : 'rgba(255,255,255,0.9)',
                color: categoryFilter === cat ? 'var(--petal)' : 'var(--espresso)',
                border: '1px solid rgba(62,39,35,0.14)',
              }}
              onClick={() => setCategoryFilter(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Error Log list */}
      {filtered.length === 0 ? (
        <div className="card">
          <p className="muted">
            No errors logged yet. Capture mistakes here or from the 🩹 button in any lesson's top bar.
          </p>
        </div>
      ) : (
        <div className="stack-sm">
          {filtered.map((entry) => {
            const isEditing = editingId === entry.id;
            const surfaceClass = entry.skill === 'speaking' ? 'surface-speaking' : 'surface-writing';

            return (
              <article
                key={entry.id}
                className={`card ${surfaceClass} stack-sm`}
                style={{ padding: '16px 20px' }}
              >
                <div className="row-between">
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="pill pill-accent">
                      {entry.skill === 'speaking' ? 'Speaking' : 'Writing'}
                    </span>
                    <span className="pill">{entry.category}</span>
                    {entry.contextLabel && (
                      <span className="muted" style={{ fontSize: 12 }}>
                        {entry.contextLabel}
                      </span>
                    )}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {formatDateTime(entry.createdAt)}
                    </span>
                    {!isEditing && (
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => startEdit(entry)}
                        title="Edit"
                        aria-label="Edit error log"
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => removeErrorLog(entry.id)}
                      title="Delete"
                      aria-label="Delete error log"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="stack-xs">
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <div className="segmented">
                        <button
                          type="button"
                          className={editSkill === 'writing' ? 'active' : ''}
                          onClick={() => {
                            setEditSkill('writing');
                            const cats = getErrorCategoriesForSkill('writing');
                            if (!cats.includes(editCategory)) setEditCategory(cats[0]);
                          }}
                        >
                          Writing
                        </button>
                        <button
                          type="button"
                          className={editSkill === 'speaking' ? 'active' : ''}
                          onClick={() => {
                            setEditSkill('speaking');
                            const cats = getErrorCategoriesForSkill('speaking');
                            if (!cats.includes(editCategory)) setEditCategory(cats[0]);
                          }}
                        >
                          Speaking
                        </button>
                      </div>
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        {getErrorCategoriesForSkill(editSkill).map((c) => (
                          <button
                            key={c}
                            type="button"
                            className="pill"
                            style={{
                              cursor: 'pointer',
                              background:
                                editCategory === c ? 'var(--espresso)' : 'rgba(255,255,255,0.9)',
                              color: editCategory === c ? 'var(--petal)' : 'var(--espresso)',
                              border: '1px solid rgba(62,39,35,0.14)',
                            }}
                            onClick={() => setEditCategory(c)}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      value={editProblem}
                      onChange={(e) => setEditProblem(e.target.value)}
                      placeholder="The problem..."
                    />
                    <textarea
                      rows={2}
                      value={editFix}
                      onChange={(e) => setEditFix(e.target.value)}
                      placeholder="The fix..."
                    />
                    <input
                      type="text"
                      value={editTakeaway}
                      onChange={(e) => setEditTakeaway(e.target.value)}
                      placeholder="The takeaway..."
                    />
                    <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => setEditingId(null)}
                      >
                        <X size={14} /> Cancel
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => handleSaveEdit(entry)}
                      >
                        Save changes
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="stack-xs">
                    {entry.problem && (
                      <div className="error-log-block error-log-problem">
                        <div className="eyebrow" style={{ fontSize: 10 }}>
                          Problem
                        </div>
                        <div style={{ fontSize: 14.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                          {entry.problem}
                        </div>
                      </div>
                    )}
                    {entry.fix && (
                      <div className="error-log-block error-log-fix">
                        <div className="row-between">
                          <div className="eyebrow" style={{ fontSize: 10 }}>
                            Fix
                          </div>
                          <SpeakButton text={entry.fix} title="Listen to fix" />
                        </div>
                        <div
                          style={{
                            fontSize: 14.5,
                            lineHeight: 1.55,
                            fontWeight: 500,
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {entry.fix}
                        </div>
                      </div>
                    )}
                    {entry.takeaway && (
                      <div className="error-log-block error-log-takeaway">
                        <div className="eyebrow" style={{ fontSize: 10 }}>
                          Takeaway
                        </div>
                        <div style={{ fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                          {entry.takeaway}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
