// Checks the built documentation (docs/*.html): every picture exists, every link to another page of the site names a page
// that exists, and every #anchor names an id on the page it points at. Exits 1 with the list of what is broken.
// Usage: node scripts/check-docs.mjs      (after node scripts/build-docs.mjs)
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const D = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const pages = readdirSync(D).filter((f) => f.endsWith('.html'));
const html = Object.fromEntries(pages.map((p) => [p, readFileSync(join(D, p), 'utf8')]));
const ids = Object.fromEntries(pages.map((p) => [p, new Set([...html[p].matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
const bad = []; let links = 0, pictures = 0;
for (const p of pages) {
  // A body in docs/_src that was not built again would pass the checks with stale text.
  const src = join(D, '_src', p);
  if (existsSync(src) && !html[p].includes(readFileSync(src, 'utf8').replace(/<!--\s*(title|description|wide):.*?-->\n?/g, '').trim())) bad.push(`${p}: is not built from docs/_src/${p}; run node scripts/build-docs.mjs`);
  for (const [, src] of html[p].matchAll(/<img[^>]*\ssrc="([^"]+)"/g)) { pictures++; if (!/^https?:/.test(src) && !existsSync(join(D, src))) bad.push(`${p}: picture ${src} does not exist`); }
  for (const [, href] of html[p].matchAll(/<a[^>]*\shref="([^"]+)"/g)) {
    if (/^(https?:|mailto:)/.test(href)) continue;
    links++;
    const [file, anchor] = href.split('#'); const target = file || p;
    if (!existsSync(join(D, target))) { bad.push(`${p}: link to ${href}, but ${target} does not exist`); continue; }
    if (anchor && ids[target] && !ids[target].has(anchor)) bad.push(`${p}: link to ${href}, but ${target} has no id "${anchor}"`);
  }
}
for (const f of readdirSync(join(D, '_src')).filter((x) => x.endsWith('.html'))) if (!pages.includes(f)) bad.push(`docs/_src/${f} has no built page; run node scripts/build-docs.mjs`);
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log(`docs: ${pages.length} pages, ${pictures} pictures, ${links} links inside the site, no problem`);
