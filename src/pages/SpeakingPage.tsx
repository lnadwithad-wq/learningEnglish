import React, { useEffect, useMemo, useState } from 'react';
import { Shuffle } from 'lucide-react';
import { loadTopicOverlay } from '../data/curriculumLoader';
import type { NormalizedTopicOverlay, TopicMeta } from '../types/curriculum';
import { AudioRecorder } from '../components/exercises/AudioRecorder';
import { CleanSelect } from '../components/CleanSelect';

export function SpeakingPage({ topics }: { topics: TopicMeta[] }) {
  const [topicId, setTopicId] = useState(topics[0]?.topic_id || 'SE');
  const [overlay, setOverlay] = useState<NormalizedTopicOverlay | null>(null);
  const [randomIdx, setRandomIdx] = useState<number | null>(null);

  const topicMeta = useMemo(
    () => topics.find((t) => t.topic_id === topicId) || topics[0],
    [topics, topicId]
  );

  useEffect(() => {
    if (!topicMeta) return;
    let cancelled = false;
    setRandomIdx(null);
    loadTopicOverlay(topicMeta).then((ov) => {
      if (!cancelled) setOverlay(ov);
    });
    return () => {
      cancelled = true;
    };
  }, [topicMeta?.topic_id]);

  const prompts = useMemo(() => {
    if (!overlay) return [];
    return overlay.units.flatMap((u) =>
      u.speaking.map((s) => ({
        ...s,
        unitNumber: u.number,
        unitTitle: u.title,
        unitId: u.id,
      }))
    );
  }, [overlay]);

  const pickRandom = () => {
    if (prompts.length === 0) return;
    setRandomIdx(Math.floor(Math.random() * prompts.length));
  };

  const visible = randomIdx !== null && prompts[randomIdx] ? [prompts[randomIdx]] : prompts;

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Speaking</h1>
        </div>
        <div className="row">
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
          <button type="button" onClick={pickRandom}>
            <Shuffle size={14} />
            Random prompt
          </button>
          {randomIdx !== null && (
            <button type="button" className="ghost" onClick={() => setRandomIdx(null)}>
              Show all
            </button>
          )}
        </div>
      </div>

      {!overlay && <p className="muted">Loading speaking prompts...</p>}

      <div className="stack-md">
        {visible.map((p, idx) => (
          <AudioRecorder
            key={p.id}
            promptId={p.id}
            topicId={topicMeta.topic_id}
            unitId={p.unitId}
            eyebrow={`Unit ${p.unitNumber}: ${p.unitTitle}`}
            prompt={p.prompt}
          />
        ))}
      </div>
    </div>
  );
}
