import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import {
  loadTopicModelsMarkdown,
  loadTopicOverlay,
  loadTransferPractice,
} from '../data/curriculumLoader';
import type {
  LanguageItem,
  NormalizedTopicOverlay,
  TopicMeta,
  TransferPracticeItem,
} from '../types/curriculum';
import { LongTextEditor } from '../components/exercises/LongTextEditor';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { CleanSelect } from '../components/CleanSelect';

type WritingMode = 'essays' | 'transfer' | 'niche' | 'models';

export function WritingPage({ topics }: { topics: TopicMeta[] }) {
  const [topicId, setTopicId] = useState(topics[0]?.topic_id || 'SE');
  const [mode, setMode] = useState<WritingMode>('essays');
  const [overlay, setOverlay] = useState<NormalizedTopicOverlay | null>(null);
  const [transferAll, setTransferAll] = useState<TransferPracticeItem[]>([]);
  const [modelsMd, setModelsMd] = useState('');
  const [showModels, setShowModels] = useState(false);
  const [limit, setLimit] = useState(12);

  const topicMeta = useMemo(
    () => topics.find((t) => t.topic_id === topicId) || topics[0],
    [topics, topicId]
  );

  useEffect(() => {
    if (!topicMeta) return;
    let cancelled = false;
    setShowModels(false);
    setLimit(12);
    Promise.all([
      loadTopicOverlay(topicMeta),
      loadTransferPractice(),
      loadTopicModelsMarkdown(topicMeta),
    ]).then(([ov, tr, mdM]) => {
      if (cancelled) return;
      setOverlay(ov);
      setTransferAll(tr);
      setModelsMd(mdM);
    });
    return () => {
      cancelled = true;
    };
  }, [topicMeta?.topic_id]);

  const langById = useMemo(() => {
    const map: Record<string, LanguageItem> = {};
    if (overlay) {
      for (const u of overlay.units) {
        for (const l of u.language) map[l.id] = l;
      }
    }
    return map;
  }, [overlay]);

  const topicTransfers = useMemo(() => {
    if (!overlay) return [];
    const unitIds = new Set(overlay.units.map((u) => u.id));
    return transferAll.filter((t) => unitIds.has(t.unit_id));
  }, [overlay, transferAll]);

  const allWriting = useMemo(() => {
    if (!overlay) return [];
    return overlay.units.flatMap((u) =>
      u.writing.map((w) => ({ ...w, unitNumber: u.number, unitTitle: u.title, unitId: u.id }))
    );
  }, [overlay]);

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between">
        <div>
          <h1>Writing</h1>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <CleanSelect
            ariaLabel="Choose topic"
            value={topicId}
            onChange={setTopicId}
            minWidth={240}
            options={topics.map((t) => ({
              value: t.topic_id,
              label: `${String(t.number).padStart(2, '0')}. ${t.title}`,
            }))}
          />
          <div className="segmented">
            <button type="button" className={mode === 'essays' ? 'active' : ''} onClick={() => setMode('essays')}>
              Unit Prompts
            </button>
            <button type="button" className={mode === 'transfer' ? 'active' : ''} onClick={() => setMode('transfer')}>
              Sentence Transfer
            </button>
            {overlay && overlay.nicheQuestionAtlas.length > 0 && (
              <button type="button" className={mode === 'niche' ? 'active' : ''} onClick={() => setMode('niche')}>
                Niche Atlas
              </button>
            )}
            <button type="button" className={mode === 'models' ? 'active' : ''} onClick={() => setMode('models')}>
              Models
            </button>
          </div>
        </div>
      </div>

      {!overlay && <p className="muted">Loading writing prompts...</p>}

      {overlay && mode === 'essays' && (
        <div className="stack-md">
          {allWriting.slice(0, limit).map((w, idx) => (
            <LongTextEditor
              key={w.id}
              promptId={w.id}
              topicId={topicMeta.topic_id}
              unitId={w.unitId}
              eyebrow={`Unit ${w.unitNumber}: ${w.unitTitle}`}
              operation={w.operation}
              prompt={w.prompt}
              suggestedLanguage={(w.optional_language_ids || []).map((id) => langById[id]).filter(Boolean)}
            />
          ))}
          {limit < allWriting.length && (
            <button type="button" onClick={() => setLimit((l) => l + 12)}>
              Load more
            </button>
          )}
        </div>
      )}

      {overlay && mode === 'transfer' && (
        <div className="stack-md">
          {topicTransfers.slice(0, limit).map((tr, idx) => {
            const target = langById[tr.target_context_id];
            return (
              <SentenceEditor
                key={tr.id}
                itemId={tr.id}
                kind="transfer"
                topicId={topicMeta.topic_id}
                unitId={tr.unit_id}
                contextId={tr.target_context_id}
                targetLabel={target?.target}
                eyebrow={String(idx + 1)}
                badgeText={`New context: ${tr.new_context}`}
                originalPrompt={tr.prompt}
                cue={tr.optional_cue || target?.target}
                hideCueByDefault={tr.cue_mode === 'uncued'}
                modelAnswer={tr.example_answer}
                guidance={tr.assessment_guidance}
              />
            );
          })}
          {limit < topicTransfers.length && (
            <button type="button" onClick={() => setLimit((l) => l + 15)}>
              Load more
            </button>
          )}
        </div>
      )}

      {overlay && mode === 'niche' && (
        <div className="stack-md">
          {overlay.nicheQuestionAtlas.slice(0, limit).map((nq, idx) => (
            <LongTextEditor
              key={nq.id}
              promptId={nq.id}
              topicId={topicMeta.topic_id}
              unitId={nq.unit_id}
              eyebrow={String(idx + 1)}
              operation={nq.theme}
              prompt={nq.prompt}
              extraGuidance={nq.argument_distinction}
              suggestedLanguage={(nq.optional_language_ids || []).map((id) => langById[id]).filter(Boolean)}
            />
          ))}
        </div>
      )}

      {overlay && mode === 'models' && (
        <div className="card stack-md">
          <div className="row-between">
            <div>
              <div className="eyebrow">Gated anchor models</div>
              <h3>{topicMeta.title} — Reference Essays</h3>
            </div>
            <button type="button" className="primary" onClick={() => setShowModels((v) => !v)}>
              {showModels ? <EyeOff size={14} /> : <Eye size={14} />}
              {showModels ? 'Hide models' : 'Reveal models after writing'}
            </button>
          </div>
          {showModels ? (
            <MarkdownRenderer content={modelsMd} />
          ) : (
            <p className="muted">
              Anchor models are hidden by default so you can draft your own response first. Click reveal when ready to compare structure and framing.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
