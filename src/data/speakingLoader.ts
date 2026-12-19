/**
 * speakingLoader.ts
 *
 * Relative-base cached loader for Speaking Part 1, Speaking Part 2, and Speaking Inventory.
 */
import type {
  Sp1TopicData,
  Sp2CardData,
  SpeakingInventoryPhrase,
  SpeakingManifest,
} from '../types/speaking';

const BASE = `${import.meta.env.BASE_URL}speaking`;

let manifestCache: Promise<SpeakingManifest> | null = null;
let inventoryCache: Promise<SpeakingInventoryPhrase[]> | null = null;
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
