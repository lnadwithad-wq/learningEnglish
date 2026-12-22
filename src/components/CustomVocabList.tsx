/**
 * CustomVocabList.tsx
 *
 * Reusable "New vocabulary" view shared across:
 *  - Writing Unit Workspace -> Resources -> New vocabulary
 *  - Speaking Workspace -> Resources -> New vocabulary
 *  - Writing Inventory -> New vocabulary
 *  - Speaking Inventory -> New vocabulary
 *
 * Features inline Gemini lexical generation (with the running bear bar!),
 * audio playback for every term & example, inline editable personal notes,
 * bookmarking, search, and clean deletion.
 */
import React, { useMemo, useState } from 'react';
import { Bookmark, BookPlus, Search, Sparkles, Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { CustomVocabEntry, ErrorSkill } from '../data/learnerDb';
import { generateLexicalEntry } from '../utils/vocabGenerator';
import { playCorrect } from '../utils/soundEngine';
import { SpeakButton } from './SpeakButton';
import { NoteEditor } from './NoteEditor';
import { BearProgressBar } from './BearProgressBar';

interface CustomVocabListProps {
  /** Visual surface tint ('writing' = sage-beige, 'speaking' = blush-pink) */
  surface: ErrorSkill;
  /** Optional topicId to allow quick filtering to "This topic" vs "All" inside workspaces */
  topicId?: string;
  unitId?: string;
  contextLabel?: string;
  /** Compact padding when embedded inside UnitWorkspace / SpeakingWorkspace */
  embedded?: boolean;
}

function CustomVocabCard({
  entry,
  surface,
  onSaveNote,
  onDelete,
}: {
  entry: CustomVocabEntry;
  surface: ErrorSkill;
  onSaveNote: (id: string, note: string) => void;
  onDelete: (id: string) => void;
}) {
  const { isSaved, toggleSaved } = useLearner();
  const [noteDraft, setNoteDraft] = useState(entry.personalNote || '');
  const [editingNote, setEditingNote] = useState(false);
  const saved = isSaved('vocabulary', entry.id);

  const commitNote = () => {
    onSaveNote(entry.id, noteDraft.trim());
    setEditingNote(false);
  };

  return (
    <article
      className={`card ${surface === 'speaking' ? 'surface-speaking' : 'surface-writing'} stack-sm`}
      style={{ padding: '16px 20px' }}
    >
      <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 17.5 }}>{entry.term}</strong>
          {entry.phonetic && (
            <span className="muted" style={{ fontSize: 13.5 }}>
              {entry.phonetic}
            </span>
          )}
          <SpeakButton text={entry.term} title="Listen to pronunciation" />
          {entry.contextLabel && (
            <span className="pill" style={{ fontSize: 11 }}>
              {entry.contextLabel}
            </span>
          )}
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button
            type="button"
            className="ghost"
            style={{ padding: 6 }}
            onClick={() =>
              toggleSaved({
                type: 'vocabulary',
                id: entry.id,
                title: entry.term,
                subtitle: entry.senses[0]?.meaning || '',
                topicId: entry.topicId,
                unitId: entry.unitId,
              })
            }
            title={saved ? 'Remove from Collection' : 'Save to Collection'}
          >
            <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className="ghost"
            style={{ padding: 6 }}
            onClick={() => onDelete(entry.id)}
            title="Delete item"
            aria-label={`Delete ${entry.term}`}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <div className="stack-sm">
        {entry.senses.map((sense, i) => (
          <div
            key={i}
            className="stack-xs"
            style={{
              paddingTop: i > 0 ? 10 : 0,
              borderTop: i > 0 ? '1px solid var(--divider)' : 'none',
            }}
          >
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span
                className={`pill ${surface === 'speaking' ? 'pill-rose' : 'pill-peach'}`}
                style={{ fontSize: 11 }}
              >
                {sense.part_of_speech}
              </span>
              <span className="pill" style={{ fontSize: 11 }}>
                {sense.register}
              </span>
            </div>
            <div style={{ fontSize: 14.5, lineHeight: 1.5, fontWeight: 500 }}>
              {sense.meaning}
            </div>
            <div className="row-between" style={{ gap: 10, alignItems: 'flex-start' }}>
              <div className="muted" style={{ fontSize: 14, lineHeight: 1.55, flex: 1 }}>
                "{sense.example}"
              </div>
              <SpeakButton text={sense.example} title="Listen to example sentence" />
            </div>
            {sense.collocations.length > 0 && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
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

      {/* Personal Note area */}
      <div
        style={{
          marginTop: 4,
          paddingTop: 10,
          borderTop: '1px solid var(--divider)',
        }}
      >
        {editingNote ? (
          <div className="stack-xs">
            <NoteEditor
              value={noteDraft}
              onChange={setNoteDraft}
              placeholder="Write your personal note, nuance, or memory cue..."
              rows={2}
              autoFocus
            />
            <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setNoteDraft(entry.personalNote || '');
                  setEditingNote(false);
                }}
              >
                Cancel
              </button>
              <button type="button" className="primary" onClick={commitNote}>
                Save note
              </button>
            </div>
          </div>
        ) : (
          <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
            <div style={{ fontSize: 13.5, lineHeight: 1.5, flex: 1 }}>
              {entry.personalNote ? (
                <>
                  <span className="eyebrow" style={{ fontSize: 10, marginRight: 8 }}>
                    My note
                  </span>
                  <span>{entry.personalNote}</span>
                </>
              ) : (
                <span className="muted" style={{ fontSize: 12.5 }}>
                  No personal note yet
                </span>
              )}
            </div>
            <button
              type="button"
              className="ghost"
              style={{ padding: '4px 9px', fontSize: 12 }}
              onClick={() => setEditingNote(true)}
            >
              {entry.personalNote ? 'Edit note' : '+ Add note'}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

export function CustomVocabList({
  surface,
  topicId,
  unitId,
  contextLabel,
  embedded = false,
}: CustomVocabListProps) {
  const {
    snapshot,
    upsertCustomVocab,
    updateCustomVocabNote,
    removeCustomVocab,
    activeGradingJobs,
    runGradingJob,
    showToast,
  } = useLearner();

  const [newTerm, setNewTerm] = useState('');
  const [newNote, setNewNote] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'this_topic'>('all');

  const jobId = `gen-vocab:list:${surface}`;
  const activeJob = activeGradingJobs.find((j) => j.id === jobId);

  const items = useMemo(
    () => (snapshot.customVocab || []).filter((item) => item.skill === surface),
    [snapshot.customVocab, surface]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (topicId && scopeFilter === 'this_topic' && item.topicId !== topicId) return false;
      if (!q) return true;
      return (
        item.term.toLowerCase().includes(q) ||
        item.personalNote.toLowerCase().includes(q) ||
        item.senses.some(
          (s) =>
            s.meaning.toLowerCase().includes(q) ||
            s.example.toLowerCase().includes(q) ||
            s.part_of_speech.toLowerCase().includes(q)
        )
      );
    });
  }, [items, topicId, scopeFilter, query]);

  const handleGenerate = async () => {
    const cleaned = newTerm.trim();
    if (!cleaned || generating) return;
    setGenerating(true);
    setError(null);
    const noteSnapshot = newNote.trim();
    try {
      await runGradingJob(jobId, surface, `Generating "${cleaned}"...`, async () => {
        const gen = await generateLexicalEntry(cleaned);
        const slug = gen.term.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
        await upsertCustomVocab({
          id: `cv:${slug}:${Date.now()}`,
          term: gen.term,
          phonetic: gen.phonetic,
          senses: gen.senses,
          personalNote: noteSnapshot,
          skill: surface,
          topicId,
          unitId,
          contextLabel,
        });
        playCorrect();
        showToast(`Saved "${gen.term}" to New vocabulary & Review`);
      });
      setNewTerm('');
      setNewNote('');
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className={embedded ? 'stack-lg' : 'page-content wide stack-lg'}>
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Personal Lexicon</div>
          <h1 style={{ marginTop: 4 }}>New vocabulary</h1>
        </div>
        {topicId && (
          <div className="segmented">
            <button
              type="button"
              className={scopeFilter === 'all' ? 'active' : ''}
              onClick={() => setScopeFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              className={scopeFilter === 'this_topic' ? 'active' : ''}
              onClick={() => setScopeFilter('this_topic')}
            >
              This lesson
            </button>
          </div>
        )}
      </div>

      {/* Inline generator card */}
      <div
        className={`card ${surface === 'speaking' ? 'surface-speaking' : 'surface-writing'} stack-sm`}
      >
        <div className="row" style={{ gap: 8 }}>
          <BookPlus size={16} />
          <span className="eyebrow">Enter your new lexical item</span>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            type="text"
            value={newTerm}
            onChange={(e) => setNewTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newTerm.trim() && !generating) {
                e.preventDefault();
                handleGenerate();
              }
            }}
            placeholder="Word, phrasal verb, idiom, or collocation..."
            style={{ flex: 1, minWidth: 220 }}
          />
          <button
            type="button"
            className="primary"
            disabled={!newTerm.trim() || generating || Boolean(activeJob && !activeJob.done)}
            onClick={handleGenerate}
          >
            <Sparkles size={14} />
            {generating || (activeJob && !activeJob.done) ? 'Generating...' : 'Generate'}
          </button>
        </div>

        <NoteEditor
          value={newNote}
          onChange={setNewNote}
          placeholder="Personal note (optional — saved automatically with the generated entry)..."
          rows={2}
        />

        {activeJob && (
          <BearProgressBar
            kind={surface}
            progress={activeJob.progress}
            label={activeJob.label}
            done={activeJob.done}
          />
        )}

        {error && (
          <div
            className="card-flat"
            style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13 }}
          >
            {error}
          </div>
        )}
      </div>

      {/* Search bar */}
      {items.length > 0 && (
        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            style={{
              position: 'absolute',
              left: 13,
              top: '50%',
              transform: 'translateY(-50%)',
              opacity: 0.5,
            }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your generated vocabulary, meanings, examples, or notes..."
            style={{ width: '100%', paddingLeft: 36 }}
          />
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="card">
          <p className="muted">
            {items.length === 0
              ? `No generated ${surface} vocabulary saved yet. Enter any word or phrase above (or use the New vocabulary tool in the top bar) to generate meanings, pronunciation, and examples automatically.`
              : 'No matching vocabulary entries found.'}
          </p>
        </div>
      ) : (
        <div className="stack-sm">
          {filtered.map((entry) => (
            <CustomVocabCard
              key={entry.id}
              entry={entry}
              surface={surface}
              onSaveNote={(id, note) => {
                updateCustomVocabNote(id, note);
                showToast('Note updated');
              }}
              onDelete={removeCustomVocab}
            />
          ))}
        </div>
      )}
    </div>
  );
}
