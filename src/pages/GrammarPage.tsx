import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, Search } from 'lucide-react';
import {
  loadCraftSeeds,
  loadGapSupplements,
  loadPatternIndex,
  loadPersonalizedPrecision,
  loadSharedGrammar,
  loadTopicOverlay,
} from '../data/curriculumLoader';
import { useLearner } from '../context/LearnerContext';
import type {
  CraftSeedItem,
  GapSupplement,
  PatternIndexItem,
  PersonalizedPrecisionExercise,
  RewriteItem,
  SharedGrammarTarget,
  TopicMeta,
} from '../types/curriculum';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { LongTextEditor } from '../components/exercises/LongTextEditor';
import { CleanSelect } from '../components/CleanSelect';

type GrammarTab = 'targets' | 'precision' | 'rewrites' | 'craft' | 'supplements';

export function GrammarPage({ topics }: { topics: TopicMeta[] }) {
  const { isSaved, toggleSaved } = useLearner();
  const [tab, setTab] = useState<GrammarTab>('targets');
  const [query, setQuery] = useState('');
  const [dimensionFilter, setDimensionFilter] = useState('ALL');
  const [rewriteTopicFilter, setRewriteTopicFilter] = useState('ALL');

  const [grammarTargets, setGrammarTargets] = useState<SharedGrammarTarget[]>([]);
  const [patterns, setPatterns] = useState<PatternIndexItem[]>([]);
  const [precisionItems, setPrecisionItems] = useState<PersonalizedPrecisionExercise[]>([]);
  const [craftSeeds, setCraftSeeds] = useState<CraftSeedItem[]>([]);
  const [gapSupplements, setGapSupplements] = useState<GapSupplement[]>([]);
  const [topicRewrites, setTopicRewrites] = useState<Array<RewriteItem & { topicTitle: string; topicId: string }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      loadSharedGrammar(),
      loadPatternIndex(),
      loadPersonalizedPrecision(),
      loadCraftSeeds(),
      loadGapSupplements(),
      Promise.all(topics.map((t) => loadTopicOverlay(t))),
    ]).then(([g, pat, prec, craft, gaps, overlays]) => {
      setGrammarTargets(g);
      setPatterns(pat);
      setPrecisionItems(prec);
      setCraftSeeds(craft);
      setGapSupplements(gaps);

      const allRw: Array<RewriteItem & { topicTitle: string; topicId: string }> = [];
      for (const ov of overlays) {
        for (const rw of ov.additionalGrammarRewrites) {
          allRw.push({ ...rw, topicTitle: ov.meta.title, topicId: ov.topicId });
        }
        for (const ic of ov.intentionConstructions) {
          if (ic.rewrite) {
            allRw.push({ ...ic.rewrite, topicTitle: ov.meta.title, topicId: ov.topicId });
          }
        }
      }
      setTopicRewrites(allRw);
      setLoading(false);
    });
  }, [topics]);

  const craftDimensions = useMemo(
    () => Array.from(new Set(craftSeeds.map((c) => c.dimension))),
    [craftSeeds]
  );

  const filteredCraft = useMemo(() => {
    const q = query.trim().toLowerCase();
    return craftSeeds.filter((c) => {
      if (dimensionFilter !== 'ALL' && c.dimension !== dimensionFilter) return false;
      if (!q) return true;
      return (
        c.technique.toLowerCase().includes(q) ||
        c.family.toLowerCase().includes(q) ||
        c.example.toLowerCase().includes(q)
      );
    });
  }, [craftSeeds, dimensionFilter, query]);

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between">
        <div>
          <h1>Grammar & Craft</h1>
        </div>
        <div className="segmented">
          <button type="button" className={tab === 'targets' ? 'active' : ''} onClick={() => setTab('targets')}>
            Grammar Bank
          </button>
          <button type="button" className={tab === 'precision' ? 'active' : ''} onClick={() => setTab('precision')}>
            Precision Lab
          </button>
          <button type="button" className={tab === 'rewrites' ? 'active' : ''} onClick={() => setTab('rewrites')}>
            Grammar Rewrites
          </button>
          <button type="button" className={tab === 'craft' ? 'active' : ''} onClick={() => setTab('craft')}>
            Craft
          </button>
          <button type="button" className={tab === 'supplements' ? 'active' : ''} onClick={() => setTab('supplements')}>
            Supplements
          </button>
        </div>
      </div>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 240 }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', opacity: 0.55 }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter grammar structures, functions, precision drills, or craft techniques..."
            style={{ width: '100%', paddingLeft: 38 }}
          />
        </div>
        {tab === 'craft' && (
          <CleanSelect
            ariaLabel="Filter by dimension"
            value={dimensionFilter}
            onChange={setDimensionFilter}
            minWidth={180}
            options={[
              { value: 'ALL', label: 'All dimensions' },
              ...craftDimensions.map((d) => ({ value: d, label: d })),
            ]}
          />
        )}
        {tab === 'rewrites' && (
          <CleanSelect
            ariaLabel="Filter by topic"
            value={rewriteTopicFilter}
            onChange={setRewriteTopicFilter}
            minWidth={220}
            options={[
              { value: 'ALL', label: 'All topics' },
              ...topics.map((t) => ({
                value: t.topic_id,
                label: `${String(t.number).padStart(2, '0')}. ${t.title}`,
              })),
            ]}
          />
        )}
      </div>

      {loading && <p className="muted">Loading grammar and craft banks...</p>}

      {/* TAB 1: SHARED GRAMMAR BANK + PATTERN INDEX */}
      {!loading && tab === 'targets' && (
        <div className="stack-md">
          {grammarTargets
            .filter(
              (g) =>
                !query.trim() ||
                g.function.toLowerCase().includes(query.toLowerCase()) ||
                g.construction.toLowerCase().includes(query.toLowerCase()) ||
                g.control.toLowerCase().includes(query.toLowerCase())
            )
            .map((g) => {
              const saved = isSaved('grammar', g.id);
              const linkedPatterns = patterns.filter((p) => p.grammar_id === g.id);
              return (
                <article key={g.id} className="card stack-sm">
                  <div className="row-between">
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <span className="pill pill-purple">{g.id}</span>
                      <h3>{g.function}</h3>
                    </div>
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: 5 }}
                      onClick={() =>
                        toggleSaved({
                          type: 'grammar',
                          id: g.id,
                          title: `${g.id}: ${g.function}`,
                          subtitle: g.construction,
                        })
                      }
                    >
                      <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                  <div className="card-flat" style={{ background: 'var(--ivory)', fontWeight: 600 }}>
                    {g.construction}
                  </div>
                  <p className="muted" style={{ fontSize: 14 }}>
                    <strong>Control & constraint:</strong> {g.control}
                  </p>
                  {linkedPatterns.length > 0 && (
                    <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                      {linkedPatterns.map((lp) => (
                        <span key={lp.id} className="pill">
                          {lp.construction}
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
        </div>
      )}

      {/* TAB 2: PERSONALIZED PRECISION PRACTICE */}
      {!loading && tab === 'precision' && (
        <div className="stack-md">
          {precisionItems
            .filter(
              (p) =>
                !query.trim() ||
                p.prompt.toLowerCase().includes(query.toLowerCase()) ||
                p.focus.toLowerCase().includes(query.toLowerCase())
            )
            .map((ex) => (
              <SentenceEditor
                key={ex.id}
                itemId={ex.id}
                kind="personal_precision"
                topicId="SHARED"
                eyebrow={ex.focus}
                badgeText={ex.existing_candidate_label || undefined}
                originalPrompt={ex.prompt}
                modelAnswer={ex.answer_guidance}
                guidance={ex.editorial_note}
              />
            ))}
        </div>
      )}

      {/* TAB 3: ADDITIONAL GRAMMAR REWRITES ACROSS TOPICS */}
      {!loading && tab === 'rewrites' && (
        <div className="stack-md">
          {topicRewrites
            .filter((rw) => rewriteTopicFilter === 'ALL' || rw.topicId === rewriteTopicFilter)
            .filter(
              (rw) =>
                !query.trim() ||
                rw.prompt.toLowerCase().includes(query.toLowerCase()) ||
                (rw.cue || '').toLowerCase().includes(query.toLowerCase())
            )
            .slice(0, 40)
            .map((rw) => (
              <SentenceEditor
                key={rw.id}
                itemId={rw.id}
                kind="grammar_rewrite"
                topicId={rw.topicId}
                eyebrow={rw.topicTitle}
                originalPrompt={rw.prompt}
                cue={rw.cue}
                modelAnswer={rw.answer}
                guidance={rw.note}
              />
            ))}
        </div>
      )}

      {/* TAB 4: CRAFT REGISTRY SEEDS */}
      {!loading && tab === 'craft' && (
        <div className="stack-md">
          <p className="muted" style={{ fontSize: 13.5 }}>
            Note: Craft Registry Seeds are candidate writing techniques for reference and practice ({filteredCraft.length} matching).
          </p>
          {filteredCraft.slice(0, 60).map((c) => {
            const saved = isSaved('craft', c.id);
            return (
              <article key={c.id} className="card stack-sm" style={{ padding: '16px 20px' }}>
                <div className="row-between">
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <span className="pill pill-peach">{c.dimension}</span>
                    <span className="pill">{c.family}</span>
                    <h3>{c.technique}</h3>
                  </div>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 5 }}
                    onClick={() =>
                      toggleSaved({
                        type: 'craft',
                        id: c.id,
                        title: c.technique,
                        subtitle: `${c.family}: ${c.constraint}`,
                      })
                    }
                  >
                    <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                  </button>
                </div>
                <div className="card-flat" style={{ background: 'var(--ivory)', fontSize: 14.5 }}>
                  {c.example}
                </div>
                <div className="muted" style={{ fontSize: 13.5 }}>
                  <strong>Constraint:</strong> {c.constraint}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* TAB 5: TARGETED GAP SUPPLEMENTS */}
      {!loading && tab === 'supplements' && (
        <div className="stack-lg">
          {gapSupplements.map((gap) => (
            <section key={gap.id} className="card stack-md">
              <div className="row-between">
                <div>
                  <span className="eyebrow">
                    {gap.topic} Supplement
                  </span>
                  <h2 style={{ marginTop: 3 }}>{gap.title}</h2>
                </div>
                {gap.reference && (
                  <a href={gap.reference} target="_blank" rel="noreferrer" className="pill pill-blue">
                    Reference link
                  </a>
                )}
              </div>
              <p style={{ lineHeight: 1.72 }}>{gap.knowledge}</p>
              <div className="stack-sm">
                <div className="eyebrow">Key language</div>
                {gap.language.map((l) => (
                  <div key={l.id} className="card-flat" style={{ padding: '10px 14px' }}>
                    <strong>{l.form}</strong> — {l.meaning}
                    <div className="muted" style={{ fontSize: 13.5, marginTop: 2 }}>
                      {l.example}
                    </div>
                  </div>
                ))}
              </div>
              {gap.recall && (
                <div className="card-flat stack-sm" style={{ background: 'var(--ivory)' }}>
                  <div className="eyebrow">Conceptual check</div>
                  <strong>{gap.recall.question}</strong>
                  <p className="muted" style={{ fontSize: 13.5 }}>
                    {gap.recall.guidance}
                  </p>
                </div>
              )}
              {gap.production_prompt && (
                <LongTextEditor
                  promptId={`${gap.id}-PROD`}
                  topicId={`GAP-${gap.topic_number}`}
                  eyebrow="Supplement production"
                  prompt={gap.production_prompt}
                />
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
