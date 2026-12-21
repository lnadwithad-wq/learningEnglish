/**
 * WritingInventoryPage.tsx
 *
 * Unified Writing Inventory hub combining Vocabulary, Grammar & Craft, Reading,
 * and Writing Models/Prompts in one calm sheer sage-beige space.
 */
import React, { useState } from 'react';
import type { TopicMeta } from '../types/curriculum';
import { VocabularyPage } from './VocabularyPage';
import { GrammarPage } from './GrammarPage';
import { ReadingPage } from './ReadingPage';
import { WritingPage } from './WritingPage';
import { CustomVocabList } from '../components/CustomVocabList';

export type WritingInventoryTab = 'vocabulary' | 'grammar' | 'reading' | 'writing' | 'new_vocab';

export function WritingInventoryPage({
  topics,
  initialTab = 'vocabulary',
  onOpenUnit,
}: {
  topics: TopicMeta[];
  initialTab?: WritingInventoryTab;
  onOpenUnit: (topicId: string, unitId?: string) => void;
}) {
  const [subTab, setSubTab] = useState<WritingInventoryTab>(initialTab);

  return (
    <div className="stack-sm writing-theme">
      <div
        className="page-content"
        style={{ paddingBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}
      >
        <div className="eyebrow">Writing Inventory</div>
        <div className="segmented">
          {(
            [
              ['vocabulary', 'Vocabulary'],
              ['grammar', 'Grammar & Craft'],
              ['reading', 'Reading'],
              ['writing', 'Writing Prompts & Models'],
              ['new_vocab', 'New vocabulary'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={subTab === id ? 'active' : ''}
              onClick={() => setSubTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'vocabulary' && <VocabularyPage topics={topics} onOpenUnit={onOpenUnit} />}
      {subTab === 'grammar' && <GrammarPage topics={topics} />}
      {subTab === 'reading' && <ReadingPage topics={topics} />}
      {subTab === 'writing' && <WritingPage topics={topics} />}
      {subTab === 'new_vocab' && <CustomVocabList surface="writing" />}
    </div>
  );
}
