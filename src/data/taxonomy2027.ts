/**
 * taxonomy2027.ts
 *
 * Guide 3: Dynamic Sorting & Umbrella Taxonomy (Track A Part 1).
 *  - 17 Shared Macro-Topics (T01-T17) for Speaking Part 3 & Writing Task 2
 *  - 4 Speaking Part 2 Umbrella Categories
 *  - 5 Writing Task 1 Categories
 *  - Editable in UI and serialized at runtime into Gemini prompts (`{{CURRENT_TAXONOMY_JSON}}`).
 *  - Records reference immutable `id` (e.g. "T04"), so renaming never breaks links.
 */

export type TaxonomyScope = 'macro_shared' | 'sp2_bucket' | 'wt1_bucket' | 'custom';

export interface TaxonomyNode {
  id: string;
  name: string;
  subThemes: string;
  scope: TaxonomyScope;
  isArchived?: boolean;
}

export const SEED_TAXONOMY_2027: TaxonomyNode[] = [
  // A. Shared Macro-Topics (SP3 + WT2 — 17 Seed Topics)
  { id: 'T01', name: 'Space Exploration', subThemes: 'Space funding, satellites, light pollution, Mars colonization', scope: 'macro_shared' },
  { id: 'T02', name: 'Sports, Competition & Fitness', subThemes: 'Pro sports economics, youth fitness, doping/ethics, esports', scope: 'macro_shared' },
  { id: 'T03', name: 'Crime, Law & Justice', subThemes: 'Sentencing vs. rehabilitation, policing, cybercrime, juvenile justice', scope: 'macro_shared' },
  { id: 'T04', name: 'The Environment & Sustainability', subThemes: 'Climate change, plastics, Water & Oceans, renewable energy', scope: 'macro_shared' },
  { id: 'T05', name: 'Animals & Human Society', subThemes: 'Conservation, zoos, factory farming, pets, animal testing', scope: 'macro_shared' },
  { id: 'T06', name: 'Technology & Innovation', subThemes: 'AI & automation, digital privacy, smart devices, scientific progress', scope: 'macro_shared' },
  { id: 'T07', name: 'Human Behaviour, Family & Relationships', subThemes: 'Parenting, aging populations, decisions, habits, generational gaps', scope: 'macro_shared' },
  { id: 'T08', name: 'Employment & Working Life', subThemes: 'Remote work, automation, leadership & workplace equality, career shifts', scope: 'macro_shared' },
  { id: 'T09', name: 'Education & Learning', subThemes: 'Curriculum, university vs. vocational, online learning, testing', scope: 'macro_shared' },
  { id: 'T10', name: 'Government, Public Policy & Global Affairs', subThemes: 'Public budgets, foreign aid, taxation, civic trust, globalization', scope: 'macro_shared' },
  { id: 'T11', name: 'Cities, Public Health & Living Standards', subThemes: 'Urbanization, housing, public transport, healthcare, lifestyle diseases', scope: 'macro_shared' },
  { id: 'T12', name: 'Media, Culture & Communication', subThemes: 'Social media algorithms, journalism, advertising, censorship', scope: 'macro_shared' },
  { id: 'T13', name: 'Art, Music, Culture & History', subThemes: 'Value of arts, museums, traditions, studying history', scope: 'macro_shared' },
  { id: 'T14', name: 'Travel & Tourism', subThemes: 'Overtourism, budget flights, cultural exchange vs. homogenization', scope: 'macro_shared' },
  { id: 'T15', name: 'Business, Money & Economics', subThemes: 'Small shops vs. chains, consumerism, CSR, economic growth', scope: 'macro_shared' },
  { id: 'T16', name: 'Language', subThemes: 'Endangered languages, global English, bilingualism, digital slang', scope: 'macro_shared' },
  { id: 'T17', name: 'Fashion & Appearance', subThemes: 'Fast fashion, uniforms, beauty standards, personal expression', scope: 'macro_shared' },

  // B. Speaking Part 2 Umbrella Buckets (4 Fixed Top-Level Buckets)
  { id: 'SP2_PEOPLE', name: 'People', subThemes: 'Famous figures, family, friends, role models', scope: 'sp2_bucket' },
  { id: 'SP2_PLACES', name: 'Places', subThemes: 'Buildings, cities, natural spots, shops, countries', scope: 'sp2_bucket' },
  { id: 'SP2_STORIES', name: 'Events & Stories', subThemes: 'Experiences, promises, discussions, times when...', scope: 'sp2_bucket' },
  { id: 'SP2_THINGS', name: 'Objects & Concepts', subThemes: 'Websites, tech, articles, food, laws, ads, sports', scope: 'sp2_bucket' },

  // C. Writing Task 1 Categories (5 Buckets)
  { id: 'WT1_DYNAMIC', name: 'Dynamic Charts', subThemes: 'Trends over time (line, bar, table)', scope: 'wt1_bucket' },
  { id: 'WT1_STATIC', name: 'Static Charts', subThemes: 'Snapshot comparisons across categories', scope: 'wt1_bucket' },
  { id: 'WT1_MIXED', name: 'Mixed Charts', subThemes: 'Combined chart types', scope: 'wt1_bucket' },
  { id: 'WT1_PROCESS', name: 'Processes', subThemes: 'Natural or manufacturing stages', scope: 'wt1_bucket' },
  { id: 'WT1_MAP', name: 'Maps', subThemes: 'Before-and-after spatial transformations', scope: 'wt1_bucket' },
];

const TAXONOMY_STORAGE_KEY = 'mandy_2027_taxonomy_v1';

export function loadTaxonomyNodes(): TaxonomyNode[] {
  try {
    const raw = localStorage.getItem(TAXONOMY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TaxonomyNode[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return SEED_TAXONOMY_2027;
}

export function saveTaxonomyNodes(nodes: TaxonomyNode[]): void {
  try {
    localStorage.setItem(TAXONOMY_STORAGE_KEY, JSON.stringify(nodes));
  } catch {
    // ignore
  }
}

export function serializeTaxonomyForPrompt(nodes: TaxonomyNode[]): string {
  const active = nodes
    .filter((n) => !n.isArchived && (n.scope === 'macro_shared' || n.scope === 'custom'))
    .map((n) => ({ id: n.id, name: n.name }));
  return JSON.stringify(active);
}
