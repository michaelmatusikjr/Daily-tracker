// Regenerates the draft of tests/test-map.txt's generated block: node tests/map-gen.js
// For each app file it lists the suites that name the file (js/x.js) or one of its exported names (7+ letters).
// Review the output, then hand-edit tests/test-map.txt (the curated file wins; this only prints a draft).
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const suites = fs.readdirSync(__dirname).filter((f) => /^(t\d+(-sw)?|nullcheck|h118)\.js$|\.mjs$/.test(f));
const src = Object.fromEntries(suites.map((f) => [f, fs.readFileSync(path.join(__dirname, f), 'utf8')]));
const files = [...fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f), ...fs.readdirSync(path.join(ROOT, 'js/views')).map((f) => 'js/views/' + f)];
const name = (f) => f.replace(/\.(m?js)$/, '').replace(/^tests\//, '').replace(/^parse-test$/, 'parse').replace(/^biblePlansCheck$/, 'biblePlans').replace(/^bibleLogicCheck$/, 'bibleLogic');
for (const f of files) {
  const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const names = [...code.matchAll(/export (?:async )?(?:function|const|let|class) ([A-Za-z0-9_]+)/g)].map((m) => m[1]).filter((n) => n.length >= 7);
  const hit = suites.filter((s) => src[s].includes(f) || src[s].includes('/' + path.basename(f)) || names.some((n) => new RegExp('\\b' + n + '\\b').test(src[s]))).map(name);
  console.log(f + ': ' + hit.join(' '));
}
