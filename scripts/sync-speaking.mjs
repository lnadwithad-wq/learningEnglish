/**
 * scripts/sync-speaking.mjs
 *
 * Copies all Speaking Part 1 (SP1_*.json) and Speaking Part 2 (SP2_*.json)
 * exercise files into public/speaking/ and builds two lightweight indices:
 *  - public/speaking/manifest.json  (topic & card metadata for browse grids)
 *  - public/speaking/inventory.json (searchable phrases/collocations/idioms)
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SRC = 'C:\\Users\\Mandy\\Downloads\\speaking inventory';
const srcDir = process.argv[2] || DEFAULT_SRC;
const outDir = path.resolve(process.cwd(), 'public', 'speaking');
const filesDir = path.join(outDir, 'files');

if (!fs.existsSync(srcDir)) {
  console.error('Speaking source folder not found:', srcDir);
  process.exit(1);
}

fs.mkdirSync(filesDir, { recursive: true });

const allJson = fs
  .readdirSync(srcDir)
  .filter((f) => f.endsWith('.json') && (f.startsWith('SP1_') || f.startsWith('SP2_')))
  .sort();

const part1 = [];
const part2 = [];
const inventory = [];

for (const filename of allJson) {
  const fullPath = path.join(srcDir, filename);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const data = JSON.parse(raw);

  // Copy JSON file cleanly
  fs.writeFileSync(path.join(filesDir, filename), raw, 'utf8');

  if (filename.startsWith('SP1_')) {
    const id = `sp1_${String(data.topic_id).padStart(2, '0')}`;
    part1.push({
      id,
      kind: 'sp1',
      number: data.topic_id,
      title: data.topic,
      file: filename,
      stats: data.stats || {},
    });

    const matchEx = (data.exercises || []).find((e) => e.template === 'matching');
    if (matchEx && Array.isArray(matchEx.items)) {
      for (const item of matchEx.items) {
        inventory.push({
          id: `${id}:${item.id}`,
          kind: 'sp1',
          sourceId: id,
          sourceNumber: data.topic_id,
          sourceTitle: data.topic,
          file: filename,
          phrase: item.phrase,
          meaning: item.meaning,
          type: item.type || 'collocation',
        });
      }
    }
  } else if (filename.startsWith('SP2_')) {
    const id = data.card_id || `sp2_${String(data.card_number).padStart(2, '0')}`;
    part2.push({
      id,
      kind: 'sp2',
      number: data.card_number,
      title: data.prompt,
      subject: data.subject || '',
      category: data.category || 'General',
      cue_points: data.cue_points || [],
      file: filename,
      stats: data.stats || {},
    });

    for (const part of data.parts || []) {
      const matchEx = (part.exercises || []).find((e) => e.template === 'matching');
      if (matchEx && Array.isArray(matchEx.items)) {
        for (const item of matchEx.items) {
          inventory.push({
            id: `${id}:${part.part_id}:${item.id}`,
            kind: 'sp2',
            sourceId: id,
            sourceNumber: data.card_number,
            sourceTitle: data.subject ? `${data.prompt} (${data.subject})` : data.prompt,
            file: filename,
            phrase: item.phrase,
            meaning: item.meaning,
            type: item.type || 'collocation',
            partTitle: part.title,
          });
        }
      }
    }
  }
}

part1.sort((a, b) => a.number - b.number);
part2.sort((a, b) => a.number - b.number);

fs.writeFileSync(
  path.join(outDir, 'manifest.json'),
  JSON.stringify({ part1, part2, generatedAt: new Date().toISOString() }, null, 2),
  'utf8'
);

fs.writeFileSync(
  path.join(outDir, 'inventory.json'),
  JSON.stringify(inventory),
  'utf8'
);

console.log(
  `Synced ${part1.length} SP1 topics, ${part2.length} SP2 cards, ${inventory.length} speaking inventory phrases.`
);
