import React, { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { NoteRecord } from '../data/learnerDb';

export function NotebookPage() {
  const { snapshot, upsertNote, removeNote, showToast } = useLearner();
  const [scopeFilter, setScopeFilter] = useState<'all' | NoteRecord['scope']>('all');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const visibleNotes = snapshot.notes.filter(
    (n) => scopeFilter === 'all' || n.scope === scopeFilter
  );

  const handleSave = async () => {
    if (!title.trim() && !content.trim()) return;
    await upsertNote({
      id: editingId ?? `general:${Date.now()}`,
      scope: 'general',
      title: title.trim() || 'Untitled note',
      content: content.trim(),
    });
    setTitle('');
    setContent('');
    setEditingId(null);
    showToast('Note saved');
  };

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Notebook</h1>
        </div>
        <div className="segmented">
          {(['all', 'general', 'unit', 'vocabulary', 'reading'] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={scopeFilter === s ? 'active' : ''}
              onClick={() => setScopeFilter(s)}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* New / Edit Note Box */}
      <section className="card stack-sm">
        <div className="eyebrow">{editingId ? 'Editing note' : 'New note'}</div>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (e.g., Concession vs. Condition, Common collocation mistakes)..."
        />
        <textarea
          rows={4}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Write your explanation, comparison, or example sentences..."
          style={{ width: '100%', resize: 'vertical' }}
        />
        <div className="row">
          <button type="button" className="primary" onClick={handleSave} disabled={!content.trim()}>
            {editingId ? <Save size={14} /> : <Plus size={14} />}
            {editingId ? 'Update note' : 'Add note'}
          </button>
          {editingId && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setEditingId(null);
                setTitle('');
                setContent('');
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </section>

      {/* Notes List */}
      <div className="stack-sm">
        {visibleNotes.length === 0 ? (
          <div className="card">
            <p className="muted">No notes in this section yet.</p>
          </div>
        ) : (
          visibleNotes.map((n) => (
            <article key={n.id} className="card stack-sm" style={{ padding: '16px 20px' }}>
              <div className="row-between">
                <div>
                  <span className="eyebrow">{n.scope}</span>
                  <h3 style={{ marginTop: 2 }}>{n.title}</h3>
                </div>
                <div className="row">
                  <span className="muted" style={{ fontSize: 12 }}>
                    {new Date(n.updatedAt).toLocaleDateString()}
                  </span>
                  {n.scope === 'general' && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        setEditingId(n.id);
                        setTitle(n.title);
                        setContent(n.content);
                      }}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => removeNote(n.id)}
                    title="Delete note"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
              <p style={{ whiteSpace: 'pre-wrap', fontSize: 14.5 }}>{n.content}</p>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
