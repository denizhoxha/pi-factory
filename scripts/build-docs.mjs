// Wraps each page body in docs/_src/ with the shared header, navigation and footer, and writes docs/<name>.html.
// Usage: node scripts/build-docs.mjs      (the site is plain files: no generator runs on GitHub Pages)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const D = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const REPO = 'https://github.com/denizhoxha/pi-factory';
const NAV = [['index', 'Home'], ['getting-started', 'Getting started'], ['how-it-works', 'How it works'], ['window', 'The window'], ['when-it-stops', 'When it stops'], ['reference', 'Reference'], ['using-bundles', 'Using bundles'], ['writing-bundles', 'Writing a bundle'], ['writing-flows', 'Writing a flow'], ['adapt', 'Adapt'], ['benchmark', 'Benchmark'], ['acknowledgements', 'Acknowledgements']];
for (const f of readdirSync(join(D, '_src')).filter((x) => x.endsWith('.html'))) {
  const name = f.replace(/\.html$/, ''); const raw = readFileSync(join(D, '_src', f), 'utf8');
  const meta = (k) => (raw.match(new RegExp(`<!--\\s*${k}:\\s*(.*?)\\s*-->`)) || [])[1] || '';
  const i = NAV.findIndex(([k]) => k === name); const prev = NAV[i - 1], next = NAV[i + 1];
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${meta('title')}${name === 'index' ? '' : ' · pi-factory'}</title>
<meta name="description" content="${meta('description')}">
<link rel="icon" href="img/icon.png">
<link rel="stylesheet" href="site.css">
</head>
<body>
<header class="top"><div class="in">
  <a class="brand" href="index.html"><img src="img/icon.png" alt="">pi-factory</a>
  <nav aria-label="Pages">${NAV.slice(1).map(([k, t]) => `<a href="${k}.html"${k === name ? ' aria-current="page"' : ''}>${t}</a>`).join('')}<a href="${REPO}">GitHub</a></nav>
</div></header>
<main${meta('wide') ? ' class="wide"' : ''}>
${raw.replace(/<!--\s*(title|description|wide):.*?-->\n?/g, '').trim()}
${name === 'index' ? '' : `<div class="next">${prev ? `<a href="${prev[0]}.html">← ${prev[1]}</a>` : '<span></span>'}${next ? `<a href="${next[0]}.html">${next[1]} →</a>` : '<span></span>'}</div>`}
</main>
<footer><div class="in"><span>pi-factory · MIT licence</span><a href="${REPO}">Source on GitHub</a><a href="acknowledgements.html">Built on the work of others</a><a href="${REPO}/issues">Report a problem</a></div></footer>
</body>
</html>
`;
  writeFileSync(join(D, `${name}.html`), html);
}
console.log('built', readdirSync(join(D, '_src')).length, 'pages');
