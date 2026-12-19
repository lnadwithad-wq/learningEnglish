import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { PortfolioEntry } from '../data/learnerDb';
import { SpeakButton } from '../components/SpeakButton';

function BlobAudioPlayer({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  if (!url) return null;
  return <audio controls src={url} style={{ width: '100%', height: 38 }} />;
}

const KIND_LABELS: Record<PortfolioEntry['kind'], string> = {
  writing: 'Paragraph',
  rewrite: 'Rewrite',
  speaking_transfer: 'Speaking Transfer',
  speaking: 'Prompt',
};

export function PortfolioPage() {
  const { snapshot, removePortfolio } = useLearner();
  const [filter, setFilter] = useState<'all' | PortfolioEntry['kind']>('all');

  const items = snapshot.portfolio.filter((p) => filter === 'all' || p.kind === filter);

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Portfolio</h1>
        </div>
        <div className="segmented">
          <button
            type="button"
            className={filter === 'all' ? 'active' : ''}
            onClick={() => setFilter('all')}
          >
            All
          </button>
          <button
            type="button"
            className={filter === 'writing' ? 'active' : ''}
            onClick={() => setFilter('writing')}
          >
            Paragraph
          </button>
          <button
            type="button"
            className={filter === 'rewrite' ? 'active' : ''}
            onClick={() => setFilter('rewrite')}
          >
            Rewrite
          </button>
          <button
            type="button"
            className={filter === 'speaking_transfer' ? 'active' : ''}
            onClick={() => setFilter('speaking_transfer')}
          >
            Speaking Transfer
          </button>
          <button
            type="button"
            className={filter === 'speaking' ? 'active' : ''}
            onClick={() => setFilter('speaking')}
          >
            Prompt
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <p className="muted">
            Nothing saved in your Portfolio yet. Save paragraphs, rewrites, speaking transfers, or speaking prompt answers to build your archive.
          </p>
        </div>
      ) : (
        <div className="stack-md">
          {items.map((item) => {
            const isSpeaking = item.kind === 'speaking' || item.kind === 'speaking_transfer';
            return (
              <article
                key={item.id}
                className={`card ${isSpeaking ? 'surface-speaking' : 'surface-writing'} stack-sm`}
              >
                <div className="row-between">
                  <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className={`pill ${isSpeaking ? 'pill-accent' : 'pill-blue'}`}>
                      {KIND_LABELS[item.kind] || item.kind}
                    </span>
                    {item.topicId && <span className="pill">{item.topicId}</span>}
                    {item.wordCount > 0 && (
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        {item.wordCount} words
                      </span>
                    )}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {item.text && <SpeakButton text={item.text} title="Listen" />}
                    <span className="muted" style={{ fontSize: 12 }}>
                      {new Date(item.updatedAt).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => removePortfolio(item.id)}
                      title="Delete entry"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div className="muted" style={{ fontSize: 13.5, fontWeight: 600 }}>
                  {item.promptText}
                </div>

                {item.audioBlob && <BlobAudioPlayer blob={item.audioBlob} />}

                {item.text && (
                  <div
                    className="card-flat"
                    style={{ background: '#FFFDF9', whiteSpace: 'pre-wrap', lineHeight: 1.7 }}
                  >
                    {item.text}
                  </div>
                )}

                {item.selfNotes && (
                  <div className="muted" style={{ fontSize: 13 }}>
                    <strong>Notes:</strong> {item.selfNotes}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
