import React, { useMemo, useState } from 'react';
import { Bookmark, ExternalLink, Search } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import type { BookmarkType } from '../data/learnerDb';

interface CollectionPageProps {
  onOpenUnit: (topicId: string, unitId: string) => void;
}

const FILTERS: Array<{ id: 'all' | BookmarkType; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'vocabulary', label: 'Vocabulary' },
  { id: 'grammar', label: 'Grammar' },
  { id: 'craft', label: 'Craft' },
  { id: 'reading', label: 'Readings' },
  { id: 'unit', label: 'Units' },
];

export function CollectionPage({ onOpenUnit }: CollectionPageProps) {
  const { snapshot, toggleSaved } = useLearner();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | BookmarkType>('all');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(snapshot.bookmarks)
      .sort((a, b) => b.createdAt - a.createdAt)
      .filter((b) => {
        if (filter !== 'all' && b.type !== filter) return false;
        if (!q) return true;
        return (
          b.title.toLowerCase().includes(q) ||
          b.subtitle.toLowerCase().includes(q) ||
          b.type.toLowerCase().includes(q)
        );
      });
  }, [snapshot.bookmarks, query, filter]);

  return (
    <div className="page-content stack-lg">
      <div>
        <h1>My Collection</h1>
      </div>

      <div className="card stack-md">
        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', opacity: 0.55 }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search saved material..."
            style={{ width: '100%', paddingLeft: 38 }}
          />
        </div>

        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={filter === f.id ? 'primary' : ''}
              style={{ padding: '6px 13px', borderRadius: 999, fontSize: 13 }}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <p className="muted">
            No saved items match this filter yet. Click the bookmark icon on any expression, grammar pattern, construction, craft seed, or unit to collect it here.
          </p>
        </div>
      ) : (
        <div className="stack-sm">
          {items.map((item) => (
            <article key={item.key} className="card row-between" style={{ padding: '15px 18px' }}>
              <div>
                <div className="eyebrow">
                  {item.type}
                </div>
                <h3 style={{ marginTop: 2 }}>{item.title}</h3>
                {item.subtitle && (
                  <p className="muted" style={{ fontSize: 13.5, marginTop: 2 }}>
                    {item.subtitle}
                  </p>
                )}
              </div>
              <div className="row">
                {item.topicId && item.unitId && (
                  <button
                    type="button"
                    onClick={() => onOpenUnit(item.topicId!, item.unitId!)}
                  >
                    Open unit
                    <ExternalLink size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="ghost"
                  onClick={() => toggleSaved(item)}
                  title="Remove bookmark"
                >
                  <Bookmark size={16} fill="currentColor" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
