/**
 * ReadingPage.tsx
 *
 * Main Reading tab: lets Mandy switch across Topics 01–06 and uses the exact same
 * dedicated TopicReadingHub (Prose Guide, Constructs, Practice) as Resources -> Readings.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { loadTopicOverlay, loadTopicSectionMarkdown } from '../data/curriculumLoader';
import type { NormalizedTopicOverlay, TopicMeta } from '../types/curriculum';
import { TopicReadingHub } from '../components/TopicReadingHub';
import { CleanSelect } from '../components/CleanSelect';

export function ReadingPage({ topics }: { topics: TopicMeta[] }) {
  const [selectedTopicId, setSelectedTopicId] = useState(topics[0]?.topic_id || 'SE');
  const [overlay, setOverlay] = useState<NormalizedTopicOverlay | null>(null);
  const [sectionBMd, setSectionBMd] = useState('');

  const topicMeta = useMemo(
    () => topics.find((t) => t.topic_id === selectedTopicId) || topics[0],
    [topics, selectedTopicId]
  );

  useEffect(() => {
    if (!topicMeta) return;
    let cancelled = false;
    Promise.all([
      loadTopicOverlay(topicMeta),
      loadTopicSectionMarkdown(topicMeta, 'B'),
    ]).then(([ov, mdB]) => {
      if (cancelled) return;
      setOverlay(ov);
      setSectionBMd(mdB);
    });
    return () => {
      cancelled = true;
    };
  }, [topicMeta?.topic_id]);

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between">
        <div className="eyebrow">Topic</div>
        <CleanSelect
          ariaLabel="Choose topic reading"
          value={selectedTopicId}
          onChange={setSelectedTopicId}
          minWidth={260}
          options={topics.map((t) => ({
            value: t.topic_id,
            label: `${String(t.number).padStart(2, '0')}. ${t.title}`,
          }))}
        />
      </div>

      {!overlay ? (
        <p className="muted">Loading readings...</p>
      ) : (
        <TopicReadingHub overlay={overlay} sectionBMd={sectionBMd} />
      )}
    </div>
  );
}
