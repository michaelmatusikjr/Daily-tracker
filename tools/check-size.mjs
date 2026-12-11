// Release check for the size rules in CLAUDE.md › Keep the code small. Exits 1 when a file breaks a
// rule and isn't covered by tools/size-baseline.json. Run from the repo root: node tools/check-size.mjs [--known]
//   - app and server files (index.html, sw.js, css/, js/, server/src/): at most 30 KB
//   - comment share of a JS/CSS file of 3 KB or more: at most 10% of its bytes
//   - docs (*.md, except the public README.md): at most 20 KB; the generated CODEMAP.md at most 25 KB
// A baseline entry lets a known file pass only while it doesn't get worse than its recorded value.
// Entries are added only with Mick's OK and his reason; remove an entry once the file meets the rule.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const KB = 1024;
const LIMITS = { app: 30 * KB, doc: 20 * KB, codemap: 25 * KB, comments: 0.10, commentMinSize: 3 * KB };
const SKIP_DIRS = new Set(['.git', 'node_modules', '.wrangler']);

const walk = (p, out = []) => {
  if (!existsSync(p)) return out;
  if (statSync(p).isDirectory()) { for (const n of readdirSync(p)) if (!SKIP_DIRS.has(n)) walk(join(p, n), out); }
  else out.push(p);
  return out;
};

/** Bytes that are comments: whole-line and trailing `//`, and `/* … *\/` blocks. Strings are skipped. */
export function commentBytes(text) {
  let n = 0, i = 0, q = null;
  while (i < text.length) {
    const c = text[i], d = text[i + 1];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; i++; continue; }
    if (c === '/' && d === '/' && text[i - 1] !== ':' && text[i - 1] !== '\\') {
      const e = text.indexOf('\n', i); const end = e < 0 ? text.length : e; n += end - i; i = end; continue;
    }
    if (c === '/' && d === '*') {
      const e = text.indexOf('*/', i + 2); const end = e < 0 ? text.length : e + 2; n += end - i; i = end; continue;
    }
    i++;
  }
  return n;
}

const files = [];
for (const root of ['index.html', 'sw.js', 'css', 'js', 'server/src']) for (const f of walk(root)) files.push({ f, kind: 'app' });
for (const f of walk('.')) if (f.endsWith('.md') && f !== 'README.md' && !f.startsWith('tests/')) files.push({ f, kind: f === 'CODEMAP.md' ? 'codemap' : 'doc' });

const baseline = existsSync('tools/size-baseline.json') ? JSON.parse(readFileSync('tools/size-baseline.json', 'utf8')) : {};
const fails = [], known = [];
let allBytes = 0, allComments = 0;
const check = (key, value, limit, label, fmt) => {
  if (value <= limit) return;
  const b = baseline[key];
  const line = `${key.replace(/#.*/, '')}: ${label} ${fmt(value)} (limit ${fmt(limit)})`;
  if (b && value <= b.max) known.push(`${line}; baseline ${fmt(b.max)}: ${b.reason}`);
  else fails.push(b ? `${line}; grew past its baseline ${fmt(b.max)}` : line);
};
const kb = (v) => (v / KB).toFixed(1) + ' KB';
const pct = (v) => (v * 100).toFixed(1) + '%';

for (const { f, kind } of files) {
  const text = readFileSync(f, 'utf8');
  const bytes = Buffer.byteLength(text);
  check(f + '#size', bytes, LIMITS[kind], 'size', kb);
  if (kind === 'app' && /\.(m?js|css)$/.test(f)) {
    const cb = commentBytes(text);
    allBytes += bytes; allComments += cb;
    if (bytes >= LIMITS.commentMinSize) check(f + '#comments', cb / bytes, LIMITS.comments, 'comments', pct);
  }
}

console.log(`Comment share across app and server code: ${pct(allComments / allBytes)}.`);
if (known.length) console.log(process.argv.includes('--known')
  ? `\nKnown (baseline, must not grow):\n  ${known.join('\n  ')}`
  : `${known.length} known baseline items, none grew (list them with --known).`);
if (fails.length) {
  console.log(`\nFAILED:\n  ${fails.join('\n  ')}\n\nFix these before releasing (split on section markers, cut comments to why/invariant/data-safety,\nmove doc sections to a new topic file), or ask Mick for an exception and add it to\ntools/size-baseline.json with his reason.`);
  process.exit(1);
}
console.log('\nSize check passed.');
