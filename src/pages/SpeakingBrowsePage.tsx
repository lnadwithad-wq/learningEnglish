/**
 * SpeakingBrowsePage.tsx
 *
 * Aeon-inspired 60%-height photo cover browser for both Speaking Part 1 (51 topics)
 * and Speaking Part 2 (49 prompts, numbered sequentially from 01), dressed in
 * ultra-sheer blush-beige tones with lesson completion progress bars.
 */
import React, { useMemo, useRef, useState } from 'react';
import { ImagePlus, Mic, Search } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  computeSpeakingProgress,
  normalizeSp2Category,
  stripParentheticalSubject,
} from '../data/speakingLoader';
import type { SpeakingManifestItem } from '../types/speaking';

const SHEER_TINTS = [
  'linear-gradient(135deg, #FBF0F2, #F6E6E8)',
  'linear-gradient(135deg, #F8EFEA, #F3E4DE)',
  'linear-gradient(135deg, #F6EEF5, #EFE2EE)',
  'linear-gradient(135deg, #FBF4EA, #F3E8D8)',
  'linear-gradient(135deg, #F4EFF3, #ECE4EC)',
];

const SP2_CATEGORIES = ['ALL', 'People', 'Places', 'Events', 'Objects'] as const;

interface SpeakingBrowsePageProps {
  kind: 'sp1' | 'sp2';
  items: SpeakingManifestItem[];
  onOpenItem: (item: SpeakingManifestItem) => void;
}

export function SpeakingBrowsePage({ kind, items, onOpenItem }: SpeakingBrowsePageProps) {
  const { snapshot, setTopicCover, showToast } = useLearner();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof SP2_CATEGORIES)[number]>('ALL');
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Assign clean sequential 01..N display numbers (so Part 2 counts Prompt 01..49, never starting at 02)
  const indexedItems = useMemo(
    () =>
      items.map((item, idx) => ({
        item,
        displayNumber: idx + 1,
        cleanTitle: stripParentheticalSubject(item.title),
        cleanCategory: kind === 'sp2' ? normalizeSp2Category(item.category) : undefined,
      })),
    [items, kind]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return indexedItems.filter(({ item, displayNumber, cleanTitle, cleanCategory }) => {
      if (kind === 'sp2' && category !== 'ALL' && cleanCategory !== category) return false;
      if (!q) return true;
      return (
        cleanTitle.toLowerCase().includes(q) ||
        (cleanCategory ?? '').toLowerCase().includes(q) ||
        String(displayNumber).padStart(2, '0').includes(q)
      );
    });
  }, [indexedItems, kind, category, query]);

  const triggerUpload = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setUploadingId(id);
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uploadingId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        await setTopicCover(uploadingId, reader.result);
        showToast('Cover image updated');
      }
      setUploadingId(null);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between" style={{ gap: 14 }}>
        <div>
          <div className="eyebrow">Speaking</div>
          <h1 style={{ marginTop: 4 }}>
            {kind === 'sp1' ? 'Speaking Part 1' : 'Speaking Part 2'}
          </h1>
        </div>

        <div style={{ position: 'relative', minWidth: 260, flex: '0 1 340px' }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', opacity: 0.5 }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={kind === 'sp1' ? 'Search Part 1 topics...' : 'Search Part 2 prompts...'}
            style={{ width: '100%', paddingLeft: 36 }}
          />
        </div>
      </div>

      {kind === 'sp2' && (
        <div className="segmented" style={{ justifySelf: 'start' }}>
          {SP2_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={category === cat ? 'active' : ''}
              onClick={() => setCategory(cat)}
            >
              {cat === 'ALL' ? 'All' : cat}
            </button>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={handleFileChange}
      />

      <div className="topics-grid">
        {filtered.map(({ item, displayNumber, cleanTitle, cleanCategory }, idx) => {
          const customCover = snapshot.topicCovers[item.id];
          const tint = SHEER_TINTS[idx % SHEER_TINTS.length];
          const prog = computeSpeakingProgress(item, snapshot);

          return (
            <article
              key={item.id}
              className="topic-card surface-speaking"
              onClick={() => onOpenItem(item)}
            >
              <div className="topic-cover" style={{ background: tint }}>
                {customCover ? (
                  <img src={customCover} alt={cleanTitle} />
                ) : (
                  <div className="topic-cover-placeholder">
                    <Mic size={30} strokeWidth={1.6} />
                  </div>
                )}
                <button
                  type="button"
                  className="topic-cover-upload"
                  onClick={(e) => triggerUpload(e, item.id)}
                  title="Add cover image"
                >
                  <ImagePlus size={12} />
                  {customCover ? 'Change image' : 'Add image'}
                </button>
              </div>

              <div className="topic-body">
                <div>
                  <div className="row-between" style={{ gap: 6 }}>
                    <span className="eyebrow">
                      {kind === 'sp1'
                        ? `Topic ${String(displayNumber).padStart(2, '0')}`
                        : `Prompt ${String(displayNumber).padStart(2, '0')}`}
                    </span>
                    {cleanCategory && (
                      <span className="pill pill-rose" style={{ fontSize: 10.5, padding: '1px 8px' }}>
                        {cleanCategory}
                      </span>
                    )}
                  </div>
                  <h3
                    style={{
                      marginTop: 5,
                      fontSize: 15.5,
                      lineHeight: 1.35,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {cleanTitle}
                  </h3>
                </div>

                <div className="stack-sm" style={{ gap: 5 }}>
                  <div className="row-between" style={{ fontSize: 12 }}>
                    <span className="muted">Progress</span>
                    <span className="muted">{prog.pct}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${prog.pct}%` }} />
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
