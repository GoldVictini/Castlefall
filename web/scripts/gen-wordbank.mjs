// Regenerates src/wordbank.js from the repo-root wordbank1.txt.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', '..', 'wordbank1.txt');
const dest = join(here, '..', 'src', 'wordbank.js');

const seen = new Set();
const words = [];
for (const line of readFileSync(src, 'utf8').split(/\r?\n/)) {
  const w = line.trim().toUpperCase();
  if (w && !seen.has(w)) { seen.add(w); words.push(w); }
}
const rows = [];
for (let i = 0; i < words.length; i += 6) {
  rows.push('  ' + words.slice(i, i + 6).map(w => JSON.stringify(w)).join(', ') + ',');
}
writeFileSync(dest,
  '// Generated from ../../wordbank1.txt by `npm run wordbank`. Do not edit by hand.\n' +
  'export const WORDBANK = [\n' + rows.join('\n').replace(/,$/, '') + '\n];\n');
console.log(`wrote ${dest} with ${words.length} words`);
