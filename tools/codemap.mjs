// Writes CODEMAP.md: one entry per app and server file with its size, its purpose (the file's first
// comment line, cut to about 30 characters) and where to look: its `// ---------- name ----------` (or `/* … */`) section
// markers with line numbers, or, in a file without markers, its first 4 export names.
// Kept under its 25 KB limit on purpose: find a function elsewhere with grep -n.
// Run from the repo root: node tools/codemap.mjs. Regenerate at every release (CLAUDE.md › Release).
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['index.html', 'sw.js', 'css', 'js', 'server/src'];
const files = [];
// A folder's own files come before its subfolders, so each folder is one group.
const walk = (p) => {
  if (!statSync(p).isDirectory()) { if (/\.(js|mjs|css|html)$/.test(p)) files.push(p); return; }
  const kids = readdirSync(p).sort().map((n) => join(p, n));
  const isDir = (k) => statSync(k).isDirectory();
  kids.filter((k) => !isDir(k)).forEach(walk);
  kids.filter(isDir).forEach(walk);
};
ROOTS.forEach(walk);

const SECTION = /^\s*(?:\/\/|\/\*)\s*-{3,}\s*(.+?)\s*-{3,}\s*(?:\*\/)?\s*$/;
const purpose = (lines) => {
  for (const l of lines.slice(0, 12)) {
    if (SECTION.test(l)) continue;
    const m = l.match(/^\s*(?:\/\/|\/\*+|\*|<!--)\s*(.*?)\s*(?:\*\/|-->)?$/);
    if (m && /[A-Za-z]/.test(m[1] || '') && !/^eslint|^@ts-/.test(m[1])) return m[1];
  }
  return '';
};

const out = ['# Code map', '', 'From `node tools/codemap.mjs`. § = line', ''];
let group = '';
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const lines = text.split('\n');
  const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.';
  if (dir !== group) { out.push('', '## ' + dir, ''); group = dir; }
  const secs = [], exps = [];
  lines.forEach((l, i) => {
    const s = l.match(SECTION);
    if (s && /^\d+(\.\d+)+$/.test(s[1].trim())) return; // a bare version number helps nobody find anything
    if (s) { secs.push('§' + s[1].replace(/ \(.*$/, '').slice(0, 20) + ':' + (i + 1)); return; }
    const e = l.match(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z0-9_$]+)/);
    if (e && !e[1].startsWith('set_')) exps.push(e[1]); // set_X: generated setters for a split module's shared state
  });
  const items = secs.length ? secs : exps.length > 5 ? [...exps.slice(0, 4), `(+${exps.length - 4} more)`] : exps;
  let why = purpose(lines);
  if (why.length > 28) why = why.slice(0, 25).replace(/\s+\S*$/, '') + '…';
  const kb = (Buffer.byteLength(text) / 1024).toFixed(0);
  out.push(`- ${f.slice(f.lastIndexOf('/') + 1)} (${kb} KB) ${why}`.trimEnd());
  if (items.length) out.push('  ' + items.join(' '));
}
writeFileSync('CODEMAP.md', out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n');
console.log(`CODEMAP.md: ${files.length} files, ${(Buffer.byteLength(out.join('\n')) / 1024).toFixed(0)} KB`);
