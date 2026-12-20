// Regenerates the precache list + version inside sw.js. Run: node tools/gen_sw_list.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const files = [];
const walk = (dir, filter) => { for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
  const rel = dir ? dir + '/' + f.name : f.name;
  if (f.isDirectory()) walk(rel, filter); else if (filter(rel)) files.push(rel);
} };
walk('src', r => r.endsWith('.js'));
walk('css', r => r.endsWith('.css'));
walk('data', r => r.endsWith('.json'));
walk('icons', r => /\.(png|svg|ico)$/.test(r));
['index.html', 'manifest.webmanifest'].forEach(f => files.push(f));
files.sort();
const h = crypto.createHash('sha1');
for (const f of files) { h.update(f); h.update(fs.readFileSync(path.join(root, f))); }
const version = h.digest('hex').slice(0, 10);
let sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const list = ["'./'", ...files.map(f => `'./${f}'`)].join(',\n  ');
sw = sw.replace(/\/\* GENERATED:START \*\/[\s\S]*?\/\* GENERATED:END \*\//, `/* GENERATED:START */\n  ${list}\n  /* GENERATED:END */`);
sw = sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`);
fs.writeFileSync(path.join(root, 'sw.js'), sw);
console.log(`sw.js: ${files.length} files, version ${version}`);
