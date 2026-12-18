/**
 * sync-curriculum.mjs
 *
 * Syncs ONLY the public-safe curriculum payload (Data, Universal_Repertoire,
 * Books/Sections, Books/Targeted_Gap_Supplements.md, MANIFEST.json) into public/curriculum/.
 *
 * Strictly excludes Private_Archive/, Editorial/, and Practice_Supplements/ per START_HERE.md.
 *
 * Usage:
 *   node scripts/sync-curriculum.mjs "C:\Users\Mandy\Downloads\final topics 1-12"
 *   node scripts/sync-curriculum.mjs --patch "C:\path\to\patch"
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const isPatch = args[0] === '--patch';
const SOURCE_DIR =
  (isPatch ? args[1] : args[0]) ||
  'C:\\Users\\Mandy\\Downloads\\Advanced_English_V4_Topics_01-23_Complete_Website_Bundle_Batch_64';
const TARGET_DIR = path.resolve(process.cwd(), 'public', 'curriculum');

const SAFE_PATHS = [
  'MANIFEST.json',
  'Data',
  'Universal_Repertoire',
  path.join('Books', 'Sections'),
  path.join('Books', 'Targeted_Gap_Supplements.md'),
];

const EXCLUDED_NAMES = new Set(['Private_Archive', 'Editorial', 'Practice_Supplements']);

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    let count = 0;
    for (const entry of fs.readdirSync(src)) {
      if (EXCLUDED_NAMES.has(entry)) continue;
      count += copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return count;
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return 1;
  }
}

if (!fs.existsSync(SOURCE_DIR)) {
  console.error(`Source folder not found: ${SOURCE_DIR}`);
  process.exit(1);
}

// On a full consolidated sync (not --patch), start clean so no stale files linger
if (!isPatch && fs.existsSync(TARGET_DIR)) {
  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
}

fs.mkdirSync(TARGET_DIR, { recursive: true });
fs.mkdirSync(path.resolve(process.cwd(), 'public', 'covers'), { recursive: true });

let copiedFiles = 0;
for (const rel of SAFE_PATHS) {
  const src = path.join(SOURCE_DIR, rel);
  const dest = path.join(TARGET_DIR, rel);
  if (!fs.existsSync(src)) continue;
  copiedFiles += copyRecursive(src, dest);
}

console.log(
  `${isPatch ? 'Applied patch' : 'Synced consolidated bundle'} from ${SOURCE_DIR}: copied ${copiedFiles} files into ${TARGET_DIR}`
);
