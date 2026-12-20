/**
 * speakingLoader.ts
 *
 * Relative-base cached loader for Speaking Part 1, Speaking Part 2, and Speaking Inventory.
 */
import type {
  Sp1TopicData,
  Sp2CardData,
  SpeakingInventoryPhrase,
  SpeakingInventorySentence,
  SpeakingManifest,
  SpeakingManifestItem,
} from '../types/speaking';
import type { LearnerSnapshot } from './learnerDb';

const BASE = `${import.meta.env.BASE_URL}speaking`;

export function normalizeSp2Category(raw?: string): 'People' | 'Places' | 'Events' | 'Objects' {
  const s = (raw || '').toLowerCase();
  if (s.includes('people') || s.includes('person')) return 'People';
  if (s.includes('place') || s.includes('building') || s.includes('city')) return 'Places';
  if (s.includes('event') || s.includes('experience') || s.includes('activity')) return 'Events';
  return 'Objects';
}

export function stripParentheticalSubject(title: string): string {
  return title.replace(/\s*\([^)]*\)\s*$/, '').trim();
}

export function computeSpeakingProgress(
  item: SpeakingManifestItem,
  snapshot: LearnerSnapshot
): { done: number; total: number; pct: number } {
  const st = item.stats || {};
  const languageWeight = st.matching_phrases || 0;
  const exerciseTotal =
    (st.matching_phrases || 0) +
    (st.gap_fill_items_total || 0) +
    (st.error_correction_items || 0) +
    (st.reconstruction_items || 0) +
    (st.context_transfer_prompts || 0) +
    (item.kind === 'sp1' ? st.speaking_questions || 0 : 1);

  const languageStepCompleted = Boolean(snapshot.unitSteps[`${item.id}:language`]?.completed);
  const languageStudiedCount = languageStepCompleted
    ? languageWeight
    : Math.min(
        languageWeight,
        Object.values(snapshot.mastery).filter(
          (m) => m.topicId === item.id && m.contextId.startsWith(`sp-phrase:${item.id}:`)
        ).length
      );

  const doneAttempts = Object.values(snapshot.attempts).filter((a) => a.topicId === item.id).length;
  const safeTotal = Math.max(1, languageWeight + exerciseTotal);
  const done = Math.min(safeTotal, languageStudiedCount + Math.min(exerciseTotal, doneAttempts));
  return {
    done,
    total: safeTotal,
    pct: Math.min(100, Math.round((done / safeTotal) * 100)),
  };
}

let manifestCache: Promise<SpeakingManifest> | null = null;
let inventoryCache: Promise<SpeakingInventoryPhrase[]> | null = null;
let sentencesCache: Promise<SpeakingInventorySentence[]> | null = null;
const fileCache = new Map<string, Promise<Sp1TopicData | Sp2CardData>>();

export function loadSpeakingManifest(): Promise<SpeakingManifest> {
  if (!manifestCache) {
    manifestCache = fetch(`${BASE}/manifest.json`).then((res) => {
      if (!res.ok) throw new Error(`Failed to load speaking manifest (${res.status})`);
      return res.json();
    });
  }
  return manifestCache;
}

export function loadSpeakingInventory(): Promise<SpeakingInventoryPhrase[]> {
  if (!inventoryCache) {
    inventoryCache = fetch(`${BASE}/inventory.json`).then((res) => {
      if (!res.ok) throw new Error(`Failed to load speaking inventory (${res.status})`);
      return res.json();
    });
  }
  return inventoryCache;
}

export function loadSpeakingSentences(): Promise<SpeakingInventorySentence[]> {
  if (!sentencesCache) {
    sentencesCache = fetch(`${BASE}/sentences.json`).then((res) => {
      if (!res.ok) throw new Error(`Failed to load speaking sentences (${res.status})`);
      return res.json();
    });
  }
  return sentencesCache;
}

export function loadSpeakingFile<T extends Sp1TopicData | Sp2CardData>(filename: string): Promise<T> {
  if (!fileCache.has(filename)) {
    fileCache.set(
      filename,
      fetch(`${BASE}/files/${encodeURIComponent(filename)}`).then((res) => {
        if (!res.ok) throw new Error(`Failed to load speaking file ${filename} (${res.status})`);
        return res.json();
      })
    );
  }
  return fileCache.get(filename) as Promise<T>;
}
