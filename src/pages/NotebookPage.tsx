import React, { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { NoteRecord, NoteScope } from '../data/learnerDb';
import { NoteEditor } from '../components/NoteEditor';
import { SpeakButton } from '../components/SpeakButton';
import { playCorrect } from '../utils/soundEngine';

const SCOPE_LABELS: Record<'all' | NoteScope, string> = {
  all: 'All',
  general: 'General',
  speaking: 'Speaking',
  unit: 'Unit',
  vocabulary: 'Vocabulary',
  reading: 'Reading',
  construct: 'Constructs',
  learned: 'Learned',
};

export function NotebookPage() {
  const { snapshot, upsertNote, removeNote, showToast } = useLearner();
  const [scopeFilter, setScopeFilter] = useState<'all' | NoteScope>('all');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [editingNote, setEditingNote] = useState<NoteRecord | null>(null);

  const visibleNotes = snapshot.notes.filter(
    (n) => scopeFilter === 'all' || n.scope === scopeFilter
  );

  const handleSave = async () => {
    if (!title.trim() && !content.trim()) return;
    if (editingNote) {
      await upsertNote({
        ...editingNote,
        title: title.trim() || editingNote.title || 'Untitled note',
        content: content.trim(),
      });
    } else {
      await upsertNote({
        id: `general:${Date.now()}`,
        scope: 'general',
        title: title.trim() || 'Untitled note',
        content: content.trim(),
      });
    }
    setTitle('');
    setContent('');
    setEditingNote(null);
    playCorrect();
    showToast('Note saved & synced to Review');
  };

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Notebook</h1>
        </div>
        <div className="segmented">
          {(['all', 'speaking', 'unit', 'vocabulary', 'reading', 'construct', 'general'] as const).map(
            (s) => (
              <button
                key={s}
                type="button"
                className={scopeFilter === s ? 'active' : ''}
                onClick={() => setScopeFilter(s)}
              >
                {SCOPE_LABELS[s]}
              </button>
            )
          )}
        </div>
      </div>

      {/* New / Edit Note Box with Aesthetic Emoji Bar */}
      <section className="card stack-sm">
        <div className="eyebrow">{editingNote ? 'Editing note' : 'New note'}</div>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (e.g., Concession vs. Condition, Pronunciation tip)..."
        />
        <NoteEditor
          rows={4}
          value={content}
          onChange={setContent}
          placeholder="Write your explanation, comparison, pronunciation cue, or example sentences..."
        />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          {editingNote && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setEditingNote(null);
                setTitle('');
                setContent('');
              }}
            >
              Cancel
            </button>
          )}
          <button type="button" className="primary" onClick={handleSave} disabled={!content.trim()}>
            {editingNote ? <Save size={14} /> : <Plus size={14} />}
            {editingNote ? 'Update note' : 'Add note'}
          </button>
        </div>
      </section>

      {/* Notes List */}
      <div className="stack-sm">
        {visibleNotes.length === 0 ? (
          <div className="card">
            <p className="muted">No notes in this section yet.</p>
          </div>
        ) : (
          visibleNotes.map((n) => {
            const surfaceCls =
              n.scope === 'speaking'
                ? 'surface-speaking'
                : n.scope === 'unit' ||
                  n.scope === 'vocabulary' ||
                  n.scope === 'reading' ||
                  n.scope === 'construct'
                ? 'surface-writing'
                : '';
            return (
              <article
                key={n.id}
                className={`card ${surfaceCls} stack-sm`}
                style={{ padding: '16px 20px' }}
              >
              <div className="row-between">
                <div>
                  <span className="eyebrow">{SCOPE_LABELS[n.scope] || n.scope}</span>
                  <h3 style={{ marginTop: 2 }}>{n.title}</h3>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <SpeakButton text={n.content} title="Listen to note" />
                  <span className="muted" style={{ fontSize: 12 }}>
                    {new Date(n.updatedAt).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setEditingNote(n);
                      setTitle(n.title);
                      setContent(n.content);
                    }}
                  >
                    Edit
                  </button>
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
              <p style={{ whiteSpace: 'pre-wrap', fontSize: 14.5, lineHeight: 1.65 }}>{n.content}</p>
            </article>
            );
          })
        )}
      </div>
    </div>
  );
}
