import React, { useRef, useState } from 'react';
import { ImagePlus, Layers } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { TopicMeta } from '../types/curriculum';

interface TopicsPageProps {
  topics: TopicMeta[];
  onOpenTopic: (topicId: string) => void;
}

const COVER_TINTS: Record<string, string> = {
  SE: 'linear-gradient(145deg, #DCEAF5, #EFE8DC)',
  SP: 'linear-gradient(145deg, #E2EFE0, #F4ECD8)',
  CR: 'linear-gradient(145deg, #EAE2F0, #F2E4E4)',
  TE: 'linear-gradient(145deg, #D9EEF2, #E6E8F4)',
  SC: 'linear-gradient(145deg, #E1F0E7, #E6ECF6)',
  HE: 'linear-gradient(145deg, #F6E4E9, #F5EFE2)',
  LC: 'linear-gradient(145deg, #F5E8DC, #EDE3F3)',
  FA: 'linear-gradient(145deg, #F7E9DF, #E8F0E4)',
  PS: 'linear-gradient(145deg, #E8E4F5, #F6E9EE)',
  RL: 'linear-gradient(145deg, #F6E5EB, #F5EEE2)',
  WK: 'linear-gradient(145deg, #E3ECF3, #EFEAE2)',
  ED: 'linear-gradient(145deg, #E4F0E6, #F4EEDB)',
  EN: 'linear-gradient(145deg, #DCEEE1, #EAF0DC)',
  AN: 'linear-gradient(145deg, #F1E8D8, #E2EDE0)',
  FOO: 'linear-gradient(145deg, #F7E7DA, #F4F0DC)',
  GEO: 'linear-gradient(145deg, #DFECEF, #EAE6DA)',
  LIFE: 'linear-gradient(145deg, #F4E6EC, #EAE8F4)',
  ECON: 'linear-gradient(145deg, #E3EBF3, #F1ECD9)',
  SOCIETY: 'linear-gradient(145deg, #EDE3F2, #F3E8E2)',
  GOVERNMENT: 'linear-gradient(145deg, #E2E6F2, #EFEAE4)',
  INTERNATIONAL: 'linear-gradient(145deg, #DCEAF2, #E6ECE8)',
  MEDIA: 'linear-gradient(145deg, #F3E5EA, #E5E8F5)',
  ART_HISTORY: 'linear-gradient(145deg, #F5EAE0, #EDE2EC)',
};

export function TopicsPage({ topics, onOpenTopic }: TopicsPageProps) {
  const { snapshot, setTopicCover, showToast } = useLearner();
  const [failedStaticCovers, setFailedStaticCovers] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<string | null>(null);

  const handleUploadClick = (e: React.MouseEvent, topicId: string) => {
    e.stopPropagation();
    uploadTargetRef.current = topicId;
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const topicId = uploadTargetRef.current;
    e.target.value = '';
    if (!file || !topicId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        await setTopicCover(topicId, reader.result);
        showToast('Cover image updated');
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="page-content wide stack-lg">
      <div>
        <h1>Topics</h1>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={handleFileChange}
      />

      <div className="topics-grid">
        {topics.map((topic) => {
          const customCover = snapshot.topicCovers[topic.topic_id];
          const staticCoverUrl = `${import.meta.env.BASE_URL}covers/${topic.key.toLowerCase()}.jpg`;
          const showStatic = !customCover && !failedStaticCovers[topic.topic_id];

          const completedUnits = new Set(
            Object.values(snapshot.unitSteps)
              .filter((s) => s.topicId === topic.topic_id && s.completed)
              .map((s) => s.unitId)
          ).size;
          const pct = Math.round((completedUnits / Math.max(1, topic.counts.units)) * 100);

          return (
            <article
              key={topic.topic_id}
              className="topic-card surface-writing"
              onClick={() => onOpenTopic(topic.topic_id)}
            >
              <div
                className="topic-cover"
                style={{ background: COVER_TINTS[topic.topic_id] || 'var(--ivory)' }}
              >
                {customCover ? (
                  <img src={customCover} alt={topic.title} />
                ) : showStatic ? (
                  <img
                    src={staticCoverUrl}
                    alt={topic.title}
                    onError={() =>
                      setFailedStaticCovers((prev) => ({ ...prev, [topic.topic_id]: true }))
                    }
                  />
                ) : (
                  <div className="topic-cover-placeholder">
                    <Layers size={28} strokeWidth={1.6} />
                    <span style={{ fontSize: 12.5, fontFamily: 'var(--ui)', fontWeight: 600 }}>
                      Topic {String(topic.number).padStart(2, '0')}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  className="topic-cover-upload"
                  onClick={(e) => handleUploadClick(e, topic.topic_id)}
                >
                  <ImagePlus size={13} />
                  {customCover ? 'Change cover' : 'Add image'}
                </button>
              </div>

              <div className="topic-body">
                <div>
                  <div className="eyebrow">Topic {String(topic.number).padStart(2, '0')}</div>
                  <h3 style={{ marginTop: 3 }}>{topic.title}</h3>
                </div>

                <div className="stack-sm">
                  <div className="row-between" style={{ fontSize: 12.5 }}>
                    <span className="muted">{topic.counts.units} units</span>
                    <span className="muted">
                      {completedUnits}/{topic.counts.units} started
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
