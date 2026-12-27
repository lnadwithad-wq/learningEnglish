/**
 * speakingStudyBank2027.ts
 *
 * Persistent local bank for 2027 Speaking Study packages (Parts 1, 2, 3):
 *  - Auto-saves every generated prompt, divided parts, vocabulary cards, and exercises
 *  - Tracks per-pack completion progress so generating a new prompt never loses previous work
 *  - Supports safe localStorage persistence + JSON Export / Import backup
 */
import type {
  SpeakingPartMode,
  SpeakingPrepareResult,
  SpeakingStudyPackage,
} from '../utils/speakingStudyPipeline';

export type StudySectionKey =
  | 'cards'
  | 'match'
  | 'speak'
  | 'practice'
  | 'whole_part'
  | 'whole_prompt'
  | 'transfer';

export interface SavedAudioClipMeta {
  id: string;
  label: string;
  text: string;
  savedAt: string;
}

export interface SavedSpeakingStudyPack {
  id: string;
  createdAt: string;
  updatedAt: string;
  part: SpeakingPartMode;
  promptTitle: string;
  rawAnswer: string;
  targets: string[];
  prepared: SpeakingPrepareResult | null;
  studyPkg: SpeakingStudyPackage;
  completedSections: Partial<Record<StudySectionKey, boolean>>;
  savedAudios?: SavedAudioClipMeta[];
}

const STORAGE_KEY = 'mandy_2027_speaking_study_bank_v1';
const MAX_PACKS = 80;

export function loadSpeakingStudyBank(): SavedSpeakingStudyPack[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedSpeakingStudyPack[]) : [];
  } catch {
    return [];
  }
}

export function saveSpeakingStudyBank(packs: SavedSpeakingStudyPack[]): boolean {
  const trimmed = packs.slice(0, MAX_PACKS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    // Progressive trim if storage quota is tight
    let copy = [...trimmed];
    while (copy.length > 1) {
      copy.pop();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
        return true;
      } catch {
        // continue trimming
      }
    }
    return false;
  }
}

export function upsertSpeakingStudyPack(
  pack: SavedSpeakingStudyPack
): SavedSpeakingStudyPack[] {
  const existing = loadSpeakingStudyBank();
  const idx = existing.findIndex((p) => p.id === pack.id);
  const next =
    idx >= 0
      ? [pack, ...existing.filter((p) => p.id !== pack.id)]
      : [pack, ...existing];
  saveSpeakingStudyBank(next);
  return next;
}

export function deleteSpeakingStudyPack(id: string): SavedSpeakingStudyPack[] {
  const next = loadSpeakingStudyBank().filter((p) => p.id !== id);
  saveSpeakingStudyBank(next);
  return next;
}

export function togglePackSectionDone(
  id: string,
  section: StudySectionKey
): SavedSpeakingStudyPack[] {
  const existing = loadSpeakingStudyBank();
  const next = existing.map((p) => {
    if (p.id !== id) return p;
    const cur = Boolean(p.completedSections?.[section]);
    return {
      ...p,
      updatedAt: new Date().toISOString(),
      completedSections: {
        ...(p.completedSections || {}),
        [section]: !cur,
      },
    };
  });
  saveSpeakingStudyBank(next);
  return next;
}

export function exportSpeakingStudyBankJson(packs: SavedSpeakingStudyPack[]): void {
  const blob = new Blob([JSON.stringify(packs, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateKey = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `mandy_2027_speaking_study_bank_${dateKey}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
