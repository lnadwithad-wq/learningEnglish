import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, ExternalLink, Save, Search } from 'lucide-react';
import {
  loadCompleteContextIndex,
  loadLexicalContrast,
  loadNounGrammar,
  loadSenseDistinctions,
  loadTransferableCore,
} from '../data/curriculumLoader';
import { MASTERY_LABELS, type MasteryStage } from '../data/learnerDb';
import { useLearner } from '../context/LearnerContext';
import type {
  CompleteContextGroup,
  ContextOccurrence,
  LexicalContrastItem,
  NounGrammarItem,
  SenseDistinctionItem,
  TopicMeta,
  TransferableCoreItem,
} from '../types/curriculum';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { CleanSelect } from '../components/CleanSelect';
import { SpeakButton } from '../components/SpeakButton';

type VocabTab = 'all' | 'core' | 'contrast' | 'senses' | 'nouns';

interface VocabularyPageProps {
  topics: TopicMeta[];
  onOpenUnit: (topicId: string, unitId: string) => void;
}

export function VocabularyPage({ topics, onOpenUnit }: VocabularyPageProps) {
  const { snapshot, markMastery, toggleSaved, isSaved, upsertNote, showToast } = useLearner();
  const [tab, setTab] = useState<VocabTab>('all');
  const [query, setQuery] = useState('');
  const [topicFilter, setTopicFilter] = useState('ALL');
  const [limit, setLimit] = useState(60);

  const [contextGroups, setContextGroups] = useState<CompleteContextGroup[]>([]);
  const [coreItems, setCoreItems] = useState<TransferableCoreItem[]>([]);
  const [contrastItems, setContrastItems] = useState<LexicalContrastItem[]>([]);
  const [senseItems, setSenseItems] = useState<SenseDistinctionItem[]>([]);
  const [nounItems, setNounItems] = useState<NounGrammarItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedContext, setSelectedContext] = useState<{
    group: CompleteContextGroup;
    occurrence: ContextOccurrence;
  } | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    Promise.all([
      loadCompleteContextIndex(),
      loadTransferableCore(),
      loadLexicalContrast(),
      loadSenseDistinctions(),
      loadNounGrammar(),
    ]).then(([ctx, core, contrast, senses, nouns]) => {
      setContextGroups(ctx);
      setCoreItems(core);
      setContrastItems(contrast);
      setSenseItems(senses);
      setNounItems(nouns);
      setLoading(false);
    });
  }, []);

  const topicIdByName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of topics) {
      map[t.key.toLowerCase()] = t.topic_id;
      map[t.title.toLowerCase()] = t.topic_id;
    }
    return map;
  }, [topics]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return contextGroups.filter((g) => {
      const matchesTopic =
        topicFilter === 'ALL' ||
        g.contexts.some((c) => c.topic.toLowerCase() === topicFilter.toLowerCase());
      if (!matchesTopic) return false;
      if (!q) return true;
      return (
        g.label.toLowerCase().includes(q) ||
        g.contexts.some(
          (c) =>
            c.meaning.toLowerCase().includes(q) ||
            c.example.toLowerCase().includes(q) ||
            c.unit_title.toLowerCase().includes(q)
        )
      );
    });
  }, [contextGroups, query, topicFilter]);

  const filteredCore = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return coreItems;
    return coreItems.filter(
      (i) =>
        i.form.toLowerCase().includes(q) ||
        i.meaning.toLowerCase().includes(q) ||
        i.function.toLowerCase().includes(q)
    );
  }, [coreItems, query]);

  const openDetail = (group: CompleteContextGroup, occ: ContextOccurrence) => {
    setSelectedContext({ group, occurrence: occ });
    const existing = snapshot.notes.find((n) => n.id === `vocab:${occ.id}`);
    setNoteDraft(existing?.content ?? '');
  };

  const handleSaveNote = async () => {
    if (!selectedContext) return;
    const occ = selectedContext.occurrence;
    await upsertNote({
      id: `vocab:${occ.id}`,
      scope: 'vocabulary',
      refId: occ.id,
      title: occ.target,
      topicId: topicIdByName[occ.topic.toLowerCase()],
      content: noteDraft,
    });
    showToast('Personal note saved');
  };

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between">
        <div>
          <h1>Vocabulary</h1>
        </div>
        <div className="segmented">
          <button type="button" className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>
            All Forms
          </button>
          <button type="button" className={tab === 'core' ? 'active' : ''} onClick={() => setTab('core')}>
            Transferable Vocab
          </button>
          <button type="button" className={tab === 'contrast' ? 'active' : ''} onClick={() => setTab('contrast')}>
            Lexical Contrasts
          </button>
          <button type="button" className={tab === 'senses' ? 'active' : ''} onClick={() => setTab('senses')}>
            Sense Distinctions
          </button>
          <button type="button" className={tab === 'nouns' ? 'active' : ''} onClick={() => setTab('nouns')}>
            Noun Grammar
          </button>
        </div>
      </div>

      {/* Search & Topic Filter */}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 240 }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', opacity: 0.55 }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(60);
            }}
            placeholder="Search expressions, meanings, functions, or examples..."
            style={{ width: '100%', paddingLeft: 38 }}
          />
        </div>
        {tab === 'all' && (
          <CleanSelect
            ariaLabel="Filter by topic"
            value={topicFilter}
            onChange={setTopicFilter}
            minWidth={220}
            options={[
              { value: 'ALL', label: 'All topics' },
              ...topics.map((t) => ({
                value: t.key,
                label: `${String(t.number).padStart(2, '0')}. ${t.title}`,
              })),
            ]}
          />
        )}
      </div>

      {loading && <p className="muted">Loading vocabulary banks...</p>}

      {/* TAB 1: COMPLETE CONTEXT INDEX + VOCABULARY DETAIL CARD */}
      {!loading && tab === 'all' && (
        <div className={selectedContext ? 'reader-split' : 'stack-md'}>
          <div className="stack-sm">
            <div className="muted" style={{ fontSize: 13 }}>
              Showing {Math.min(limit, filteredGroups.length)} of {filteredGroups.length} form groups
            </div>
            {filteredGroups.slice(0, limit).map((group) => (
              <div key={group.form_id} className="card stack-sm" style={{ padding: '14px 18px' }}>
                <div
                  className="row-between"
                  style={{ cursor: 'pointer' }}
                  onClick={() => group.contexts[0] && openDetail(group, group.contexts[0])}
                >
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <strong>{group.label}</strong>
                    <SpeakButton text={group.label} title="Listen to pronunciation" />
                    {group.contexts.length > 1 && (
                      <span className="pill pill-purple">
                        {group.contexts.length} separate contexts
                      </span>
                    )}
                  </div>
                </div>
                <div className="stack-sm">
                  {group.contexts.map((occ) => {
                    const rec = snapshot.mastery[occ.id];
                    const isSelected = selectedContext?.occurrence.id === occ.id;
                    return (
                      <div
                        key={occ.id}
                        className="card-flat row-between"
                        style={{
                          padding: '9px 12px',
                          cursor: 'pointer',
                          background: isSelected ? 'var(--ivory)' : undefined,
                          borderColor: isSelected ? 'var(--espresso)' : undefined,
                        }}
                        onClick={() => openDetail(group, occ)}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5 }}>{occ.meaning}</div>
                          <div className="muted" style={{ fontSize: 12 }}>
                            {occ.topic} — {occ.unit_title}
                          </div>
                        </div>
                        <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                          {rec && (
                            <span className={`mastery-dot stage-${rec.stage}`}>0{rec.stage}</span>
                          )}
                          <span className="pill">{occ.topic}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {limit < filteredGroups.length && (
              <button type="button" onClick={() => setLimit((l) => l + 60)}>
                Load more ({filteredGroups.length - limit} remaining)
              </button>
            )}
          </div>

          {/* Vocabulary Detail Card (matching Slide 3/7) */}
          {selectedContext && (
            <aside className="reader-sticky">
              {(() => {
                const { group, occurrence: occ } = selectedContext;
                const tid = topicIdByName[occ.topic.toLowerCase()] || 'SE';
                const rec = snapshot.mastery[occ.id];
                const saved = isSaved('vocabulary', occ.id);
                return (
                  <div className="card stack-md">
                    <div className="row-between">
                      <span className="eyebrow">Vocabulary / {occ.topic}</span>
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: 5 }}
                        onClick={() =>
                          toggleSaved({
                            type: 'vocabulary',
                            id: occ.id,
                            title: occ.target,
                            subtitle: occ.meaning,
                            topicId: tid,
                            unitId: occ.unit_id,
                          })
                        }
                      >
                        <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />
                      </button>
                    </div>

                    <div>
                      <h2 style={{ fontSize: 22 }}>{occ.target}</h2>
                      <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>
                        {occ.register_normalized || occ.register}
                      </div>
                    </div>

                    <div>
                      <div className="eyebrow">Meaning</div>
                      <p style={{ marginTop: 3 }}>{occ.meaning}</p>
                    </div>

                    <div>
                      <div className="eyebrow">Contextual example</div>
                      <div
                        className="card-flat"
                        style={{ marginTop: 5, background: 'var(--ivory)', fontSize: 14.5 }}
                      >
                        {occ.example}
                      </div>
                    </div>

                    {occ.register && occ.register !== occ.register_normalized && (
                      <div>
                        <div className="eyebrow">Usage & register constraints</div>
                        <p className="muted" style={{ fontSize: 13.5, marginTop: 3 }}>
                          {occ.register}
                        </p>
                      </div>
                    )}

                    {/* 5-Stage Mastery Control */}
                    <div>
                      <div className="eyebrow" style={{ marginBottom: 6 }}>
                        Mastery stage (this context only)
                      </div>
                      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                        {([1, 2, 3, 4, 5] as MasteryStage[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            className={rec?.stage === st ? 'primary' : ''}
                            style={{ padding: '5px 10px', fontSize: 12 }}
                            title={MASTERY_LABELS[st].desc}
                            onClick={() =>
                              markMastery({
                                contextId: occ.id,
                                topicId: tid,
                                unitId: occ.unit_id,
                                target: occ.target,
                                meaning: occ.meaning,
                                exactStage: st,
                              })
                            }
                          >
                            0{st} {MASTERY_LABELS[st].title.split(' ')[0]}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Cross-topic occurrences */}
                    <div>
                      <div className="eyebrow" style={{ marginBottom: 6 }}>
                        Appears in ({group.contexts.length})
                      </div>
                      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                        {group.contexts.map((c) => {
                          const cTid = topicIdByName[c.topic.toLowerCase()] || tid;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              style={{ padding: '5px 10px', fontSize: 12 }}
                              onClick={() => onOpenUnit(cTid, c.unit_id)}
                            >
                              {c.topic} ({c.unit_id})
                              <ExternalLink size={12} />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Personal Notes */}
                    <div className="stack-sm">
                      <div className="eyebrow">My notes</div>
                      <textarea
                        rows={3}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="Add your own example or observation..."
                        style={{ width: '100%', fontSize: 13.5 }}
                      />
                      <button type="button" onClick={handleSaveNote} style={{ justifySelf: 'start' }}>
                        <Save size={14} />
                        Save note
                      </button>
                    </div>
                  </div>
                );
              })()}
            </aside>
          )}
        </div>
      )}

      {/* TAB 2: CURATED TRANSFERABLE CORE */}
      {!loading && tab === 'core' && (
        <div className="stack-md">
          {filteredCore.map((item) => {
            const saved = isSaved('vocabulary', item.id);
            return (
              <article key={item.id} className="card stack-sm">
                <div className="row-between">
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <h3>{item.form}</h3>
                    <span className="pill pill-blue">{item.function}</span>
                  </div>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 5 }}
                    onClick={() =>
                      toggleSaved({
                        type: 'vocabulary',
                        id: item.id,
                        title: item.form,
                        subtitle: item.meaning,
                      })
                    }
                  >
                    <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                  </button>
                </div>
                <p>
                  <strong>Meaning:</strong> {item.meaning}
                </p>
                <div className="card-flat" style={{ background: 'var(--ivory)', fontSize: 14.5 }}>
                  {item.example}
                </div>
                {item.usage_constraint && (
                  <p className="muted" style={{ fontSize: 13.5 }}>
                    <strong>Constraint:</strong> {item.usage_constraint}
                  </p>
                )}
                {item.controlled_transfer && (
                  <div style={{ marginTop: 6 }}>
                    <SentenceEditor
                      itemId={`${item.id}-CT`}
                      kind="transfer"
                      topicId="CORE"
                      eyebrow="Controlled transfer"
                      originalPrompt={item.controlled_transfer.prompt}
                      cue={item.controlled_transfer.cue}
                      modelAnswer={item.controlled_transfer.model_answer}
                      guidance={item.controlled_transfer.scoring}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* TAB 3: LEXICAL CONTRASTS */}
      {!loading && tab === 'contrast' && (
        <div className="stack-md">
          {Object.entries(
            contrastItems
              .filter(
                (i) =>
                  !query.trim() ||
                  i.form.toLowerCase().includes(query.toLowerCase()) ||
                  i.meaning.toLowerCase().includes(query.toLowerCase()) ||
                  i.group.toLowerCase().includes(query.toLowerCase())
              )
              .reduce<Record<string, LexicalContrastItem[]>>((acc, item) => {
                (acc[item.group] ||= []).push(item);
                return acc;
              }, {})
          ).map(([groupName, items]) => (
            <section key={groupName} className="card stack-sm">
              <div className="eyebrow">{groupName}</div>
              <div className="stack-sm">
                {items.map((it) => (
                  <div key={it.id} className="card-flat stack-sm" style={{ padding: '12px 14px' }}>
                    <div className="row-between">
                      <strong>{it.form}</strong>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {it.id}
                      </span>
                    </div>
                    <div style={{ fontSize: 14 }}>{it.meaning}</div>
                    <div className="muted" style={{ fontSize: 13.5, fontStyle: 'italic' }}>
                      {it.example}
                    </div>
                    {it.constraint && (
                      <div className="pill pill-gold" style={{ justifySelf: 'start', fontWeight: 600 }}>
                        {it.constraint}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* TAB 4: SENSE DISTINCTIONS */}
      {!loading && tab === 'senses' && (
        <div className="stack-md">
          {senseItems
            .filter(
              (i) =>
                !query.trim() ||
                i.form.toLowerCase().includes(query.toLowerCase()) ||
                i.sense.toLowerCase().includes(query.toLowerCase())
            )
            .map((it) => (
              <div key={it.id} className="card stack-sm">
                <div className="row-between">
                  <h3>{it.form}</h3>
                  <span className="pill pill-purple">{it.group}</span>
                </div>
                <p>{it.sense}</p>
                <div className="card-flat" style={{ background: 'var(--ivory)', fontSize: 14.5 }}>
                  {it.example}
                </div>
                {it.constraint && (
                  <p className="muted" style={{ fontSize: 13 }}>
                    {it.constraint}
                  </p>
                )}
              </div>
            ))}
        </div>
      )}

      {/* TAB 5: NOUN GRAMMAR & COUNTABILITY */}
      {!loading && tab === 'nouns' && (
        <div className="stack-md">
          {nounItems
            .filter(
              (i) =>
                !query.trim() ||
                i.form.toLowerCase().includes(query.toLowerCase()) ||
                i.grammar.toLowerCase().includes(query.toLowerCase())
            )
            .map((it) => (
              <div key={it.id} className="card stack-sm">
                <div className="row-between">
                  <h3>{it.form}</h3>
                  <span className="pill pill-blue">{it.group}</span>
                </div>
                <p>
                  <strong>Grammar:</strong> {it.grammar}
                </p>
                <div className="card-flat" style={{ background: 'var(--ivory)', fontSize: 14.5 }}>
                  {it.example}
                </div>
                {it.constraint && (
                  <p className="muted" style={{ fontSize: 13 }}>
                    {it.constraint}
                  </p>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
