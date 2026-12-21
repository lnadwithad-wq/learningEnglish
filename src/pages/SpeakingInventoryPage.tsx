/**
 * SpeakingInventoryPage.tsx
 *
 * Searchable Speaking Inventory across all 51 Part 1 topics and 49 Part 2 cue cards:
 *  - Phrases tab: 3,006 natural American English phrases, collocations, idioms & structures
 *  - Sentences tab: 1,456 core natural sentences from Gap-Fill 1–3 (SP1 & SP2) & Reconstruction (SP2)
 * Both tabs support listening, bookmarking to Collection, and jumping straight to the lesson.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, ExternalLink, Search } from 'lucide-react';
import {
  loadSpeakingInventory,
  loadSpeakingSentences,
  stripParentheticalSubject,
} from '../data/speakingLoader';
import { useLearner } from '../context/LearnerContext';
import type {
  SpeakingInventoryPhrase,
  SpeakingInventorySentence,
  SpeakingManifestItem,
} from '../types/speaking';
import { SpeakButton } from '../components/SpeakButton';
import { CustomVocabList } from '../components/CustomVocabList';

interface SpeakingInventoryPageProps {
  manifestItems: SpeakingManifestItem[];
  onOpenSpeaking: (item: SpeakingManifestItem) => void;
}

export function SpeakingInventoryPage({
  manifestItems,
  onOpenSpeaking,
}: SpeakingInventoryPageProps) {
  const { isSaved, toggleSaved } = useLearner();
  const [sectionTab, setSectionTab] = useState<'phrases' | 'sentences' | 'new_vocab'>('phrases');
  const [phrases, setPhrases] = useState<SpeakingInventoryPhrase[]>([]);
  const [sentences, setSentences] = useState<SpeakingInventorySentence[]>([]);
  const [loading, setLoading] = useState(true);
  const [partFilter, setPartFilter] = useState<'all' | 'sp1' | 'sp2'>('all');
  const [typeFilter, setTypeFilter] = useState<
    'all' | 'collocation' | 'idiom' | 'phrasal_verb' | 'structure'
  >('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadSpeakingInventory().catch(() => []),
      loadSpeakingSentences().catch(() => []),
    ]).then(([phraseList, sentenceList]) => {
      if (!cancelled) {
        setPhrases(phraseList);
        setSentences(sentenceList);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const manifestIndexById = useMemo(() => {
    const map = new Map<string, { item: SpeakingManifestItem; displayNum: number }>();
    let p1 = 0;
    let p2 = 0;
    for (const m of manifestItems) {
      const displayNum = m.kind === 'sp1' ? ++p1 : ++p2;
      map.set(m.id, { item: m, displayNum });
    }
    return map;
  }, [manifestItems]);

  const filteredPhrases = useMemo(() => {
    const q = query.trim().toLowerCase();
    return phrases.filter((p) => {
      if (partFilter !== 'all' && p.kind !== partFilter) return false;
      if (typeFilter !== 'all') {
        const normType = (p.type || '').toLowerCase().replace(/[\s-]+/g, '_');
        if (typeFilter === 'collocation' && !normType.includes('collocation')) return false;
        if (
          typeFilter === 'idiom' &&
          !normType.includes('idiom') &&
          !normType.includes('expression')
        )
          return false;
        if (
          typeFilter === 'phrasal_verb' &&
          !normType.includes('phrasal') &&
          !normType.includes('verb')
        )
          return false;
        if (
          typeFilter === 'structure' &&
          !normType.includes('structure') &&
          !normType.includes('frame') &&
          !normType.includes('discourse')
        )
          return false;
      }
      if (!q) return true;
      return (
        p.phrase.toLowerCase().includes(q) ||
        p.meaning.toLowerCase().includes(q) ||
        p.sourceTitle.toLowerCase().includes(q)
      );
    });
  }, [phrases, partFilter, typeFilter, query]);

  const filteredSentences = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sentences.filter((s) => {
      if (partFilter !== 'all' && s.kind !== partFilter) return false;
      if (!q) return true;
      return (
        s.sentence.toLowerCase().includes(q) ||
        s.sourceTitle.toLowerCase().includes(q) ||
        (s.partTitle || '').toLowerCase().includes(q)
      );
    });
  }, [sentences, partFilter, query]);

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Speaking</div>
          <h1 style={{ marginTop: 4 }}>Speaking Inventory</h1>
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented">
            <button
              type="button"
              className={sectionTab === 'phrases' ? 'active' : ''}
              onClick={() => {
                setSectionTab('phrases');
                setLimit(60);
              }}
            >
              Phrases
            </button>
            <button
              type="button"
              className={sectionTab === 'sentences' ? 'active' : ''}
              onClick={() => {
                setSectionTab('sentences');
                setLimit(60);
              }}
            >
              Sentences
            </button>
            <button
              type="button"
              className={sectionTab === 'new_vocab' ? 'active' : ''}
              onClick={() => {
                setSectionTab('new_vocab');
                setLimit(60);
              }}
            >
              New vocabulary
            </button>
          </div>
          {sectionTab !== 'new_vocab' && (
            <div className="segmented">
              {(
                [
                  ['all', 'All'],
                  ['sp1', 'Part 1'],
                  ['sp2', 'Part 2'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={partFilter === id ? 'active' : ''}
                  onClick={() => {
                    setPartFilter(id);
                    setLimit(60);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {sectionTab === 'new_vocab' ? (
        <CustomVocabList surface="speaking" embedded />
      ) : (
      <>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 260 }}>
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
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(60);
            }}
            placeholder={
              sectionTab === 'phrases'
                ? 'Search spoken phrases, idioms, meanings, or topics...'
                : 'Search core speaking sentences or topics...'
            }
            style={{ width: '100%', paddingLeft: 36 }}
          />
        </div>
        {sectionTab === 'phrases' && (
          <div className="segmented">
            {(
              [
                ['all', 'All types'],
                ['collocation', 'Collocations'],
                ['idiom', 'Idioms'],
                ['phrasal_verb', 'Phrasal verbs'],
                ['structure', 'Structures'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={typeFilter === id ? 'active' : ''}
                onClick={() => {
                  setTypeFilter(id);
                  setLimit(60);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <p className="muted">Loading speaking inventory...</p>
      ) : sectionTab === 'phrases' ? (
        <div className="stack-sm">
          {filteredPhrases.slice(0, limit).map((item) => {
            const saved = isSaved('vocabulary', item.id);
            const targetEntry = manifestIndexById.get(item.sourceId);
            const cleanSourceTitle = stripParentheticalSubject(item.sourceTitle);
            return (
              <article
                key={item.id}
                className="card surface-speaking stack-xs"
                style={{ padding: '14px 18px' }}
              >
                <div className="row-between" style={{ gap: 8 }}>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <strong style={{ fontSize: 15.5 }}>{item.phrase}</strong>
                    <SpeakButton text={item.phrase} title="Listen to phrase" />
                    <span className="pill pill-rose" style={{ fontSize: 11 }}>
                      {item.type.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {targetEntry && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: '4px 9px', fontSize: 12 }}
                        onClick={() => onOpenSpeaking(targetEntry.item)}
                      >
                        {item.kind === 'sp1'
                          ? `Part 1 #${String(targetEntry.displayNum).padStart(2, '0')}`
                          : `Prompt ${String(targetEntry.displayNum).padStart(2, '0')}`}
                        <ExternalLink size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: 6 }}
                      onClick={() =>
                        toggleSaved({
                          type: 'vocabulary',
                          id: item.id,
                          title: item.phrase,
                          subtitle: item.meaning,
                          topicId: item.sourceId,
                        })
                      }
                      title={saved ? 'Remove from Collection' : 'Save to Collection'}
                    >
                      <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 14 }}>{item.meaning}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {cleanSourceTitle}
                  {item.partTitle ? ` — ${item.partTitle}` : ''}
                </div>
              </article>
            );
          })}

          {filteredPhrases.length > limit && (
            <button
              type="button"
              style={{ justifySelf: 'center', marginTop: 8 }}
              onClick={() => setLimit((n) => n + 60)}
            >
              Show more
            </button>
          )}
        </div>
      ) : (
        <div className="stack-sm">
          {filteredSentences.slice(0, limit).map((item) => {
            const bmId = `sp-inv-sent:${item.id}`;
            const saved = isSaved('vocabulary', bmId);
            const targetEntry = manifestIndexById.get(item.sourceId);
            const cleanSourceTitle = stripParentheticalSubject(item.sourceTitle);
            return (
              <article
                key={item.id}
                className="card surface-speaking stack-xs"
                style={{ padding: '14px 18px' }}
              >
                <div className="row-between" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <p style={{ fontSize: 15, fontWeight: 500, lineHeight: 1.6, flex: 1 }}>
                    {item.sentence}
                  </p>
                  <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                    <SpeakButton text={item.sentence} title="Listen to sentence" />
                    {targetEntry && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: '4px 9px', fontSize: 12 }}
                        onClick={() => onOpenSpeaking(targetEntry.item)}
                      >
                        {item.kind === 'sp1'
                          ? `Part 1 #${String(targetEntry.displayNum).padStart(2, '0')}`
                          : `Prompt ${String(targetEntry.displayNum).padStart(2, '0')}`}
                        <ExternalLink size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: 6 }}
                      onClick={() =>
                        toggleSaved({
                          type: 'vocabulary',
                          id: bmId,
                          title: item.sentence,
                          subtitle: cleanSourceTitle,
                          topicId: item.sourceId,
                        })
                      }
                      title={saved ? 'Remove from Collection' : 'Save sentence to Collection'}
                    >
                      <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {cleanSourceTitle}
                  {item.partTitle ? ` — ${item.partTitle}` : ''}
                </div>
              </article>
            );
          })}

          {filteredSentences.length > limit && (
            <button
              type="button"
              style={{ justifySelf: 'center', marginTop: 8 }}
              onClick={() => setLimit((n) => n + 60)}
            >
              Show more
            </button>
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
}
