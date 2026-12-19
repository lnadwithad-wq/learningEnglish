/**
 * EverydaySpokenPage.tsx
 *
 * Mandy's personal Everyday Spoken English space (sheer blush-beige).
 * Everything added here saves directly to Notebook (scope: 'speaking') and
 * enters the unified Daily Review automatically.
 */
import React, { useMemo, useState } from 'react';
import { Plus, Save, Search, Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { NoteRecord } from '../data/learnerDb';
import { NoteEditor } from '../components/NoteEditor';
import { SpeakButton } from '../components/SpeakButton';
import { playCorrect } from '../utils/soundEngine';

export function EverydaySpokenPage() {
  const { snapshot, upsertNote, removeNote, showToast } = useLearner();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [editing, setEditing] = useState<NoteRecord | null>(null);
  const [query, setQuery] = useState('');

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshot.notes.filter((n) => {
      if (n.scope !== 'speaking') return false;
      if (!n.id.startsWith('everyday:')) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)
      );
    });
  }, [snapshot.notes, query]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !content.trim()) return;
    if (editing) {
      await upsertNote({
        ...editing,
        title: title.trim() || editing.title,
        content: content.trim(),
      });
    } else {
      await upsertNote({
        id: `everyday:${Date.now()}`,
        scope: 'speaking',
        title: title.trim() || 'Everyday expression',
        content: content.trim() || title.trim(),
      });
    }
    setTitle('');
    setContent('');
    setEditing(null);
    playCorrect();
    showToast('Saved to Everyday Spoken & Notebook');
  };

  return (
    <div className="page-content stack-lg">
      <div className="row-between" style={{ gap: 12 }}>
        <div>
          <div className="eyebrow">Speaking</div>
          <h1 style={{ marginTop: 4 }}>Everyday Spoken English</h1>
        </div>
        <div style={{ position: 'relative', minWidth: 240, flex: '0 1 320px' }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', opacity: 0.5 }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your everyday phrases..."
            style={{ width: '100%', paddingLeft: 36 }}
          />
        </div>
      </div>

      <section className="card surface-speaking stack-sm">
        <div className="eyebrow">{editing ? 'Edit entry' : 'Add everyday phrase or note'}</div>
        <form className="stack-sm" onSubmit={handleSave}>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Expression or situation (e.g., 'off the top of my head', 'casual reactions')..."
          />
          <NoteEditor
            rows={3}
            value={content}
            onChange={setContent}
            placeholder="How native speakers use it, your own natural example, or tone note..."
          />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            {editing && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setEditing(null);
                  setTitle('');
                  setContent('');
                }}
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              className="primary"
              disabled={!title.trim() && !content.trim()}
            >
              {editing ? <Save size={14} /> : <Plus size={14} />}
              {editing ? 'Update' : 'Add phrase'}
            </button>
          </div>
        </form>
      </section>

      <div className="stack-sm">
        {entries.length === 0 ? (
          <div className="card surface-speaking">
            <p className="muted">
              Your personal Everyday Spoken English notebook is empty. Add natural expressions you hear in podcasts, shows, or conversations above.
            </p>
          </div>
        ) : (
          entries.map((entry) => (
            <article
              key={entry.id}
              className="card surface-speaking stack-sm"
              style={{ padding: '16px 20px' }}
            >
              <div className="row-between">
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <h3>{entry.title}</h3>
                  <SpeakButton text={entry.title} title="Listen to expression" />
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <SpeakButton text={entry.content} label="Example" title="Listen to example" />
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setEditing(entry);
                      setTitle(entry.title);
                      setContent(entry.content);
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 6 }}
                    onClick={() => removeNote(entry.id)}
                    title="Delete entry"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
              <p style={{ whiteSpace: 'pre-wrap', fontSize: 14.5, lineHeight: 1.65 }}>
                {entry.content}
              </p>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
