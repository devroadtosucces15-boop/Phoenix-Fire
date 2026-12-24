// Page load speed (phoenix/speed.mjs): the built site must stay light, and the speed pass must not lose or reorder anything.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import { t, done } from './lib.mjs';
import { current } from '../phoenix/speed.mjs';
const root = path.resolve(import.meta.dirname, '..'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'speed-'));
const log = execFileSync(process.execPath, ['phoenix/build.mjs', '--live', '--out', out], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const read = (f) => fs.readFileSync(path.join(out, f), 'utf8'), has = (f) => fs.existsSync(path.join(out, f)), pages = fs.readdirSync(out).filter((f) => f.endsWith('.html')), html = Object.fromEntries(pages.map((f) => [f, read(f)]));
const home = html['index.html'], size = (f) => { const b = fs.readFileSync(path.join(out, f)); return /\.(css|js|html)$/.test(f) ? zlib.gzipSync(b).length : b.length; };

t('the speed pass ran', /speed pass on \d{3,} pages/.test(log), log.match(/speed pass.*/)?.[0]);
for (const f of ['crest-lg.avif', 'crest-md.png']) t(`${f} matches today's crest art (if not: phoenix/speed/README.md)`, current(f));

const eager = (h) => [...new Set([...h.matchAll(/<(?:link rel="stylesheet" href|script src|img[^>]*? src|link rel="preload" href)="([\w.-]+)"[^>]*>/g)].filter((m) => !/loading="lazy"/.test(m[0])).map((m) => m[1]))].filter(has);
const weight = (f) => Math.round((size(f) + eager(html[f]).reduce((n, x) => n + size(x), 0)) / 1024);
t('the home page stays under 600 KB (it was 2,439 KB before the speed pass)', weight('index.html') < 600, weight('index.html') + ' KB');
t('the results, squad and Hub pages stay under 600 KB', ['results.html', 'squad.html', 'hub.html'].every((f) => weight(f) < 600), ['results.html', 'squad.html', 'hub.html'].map((f) => `${f} ${weight(f)}`).join(', '));
t('no page shows a crest over 100 KB', !pages.some((f) => /<img[^>]*\ssrc="crest(-lg)?\.png"/.test(html[f])));
t('the logo on every page stays under 30 KB', size('crest-sm.png') < 30000);
t('the big crest falls back to the original where AVIF is missing', /src="crest-lg\.avif" onerror="this\.onerror=null;this\.src='crest-lg\.png'"/.test(home) && has('crest-lg.png'));
t('the original crests are still published for share pictures and embeds', ['crest.png', 'crest-lg.png', 'share.png', 'assets/crest.png'].every(has));

t('no page asks Google for Inter and Oswald', !pages.some((f) => /googleapis\.com\/css2\?family=Inter/.test(html[f])));
const fonts = read('fonts.css'), files = [...fonts.matchAll(/url\(([\w-]+\.woff2)\)/g)].map((m) => m[1]);
t('every font file named in fonts.css is published, with the licence', files.length === 43 && files.every(has) && has('font-LICENSE.txt'));
t('same weights as before', ['Inter 400', 'Inter 500', 'Inter 600', 'Inter 700', 'Oswald 500', 'Oswald 600', 'Oswald 700'].every((x) => { const [n, w] = x.split(' '); return new RegExp(`font-family: '${n}';[^}]*font-weight: ${w};`).test(fonts); }));

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ''), core = strip(read('core.css')), shell = fs.readFileSync(path.join(root, 'next/lib/ui.mjs'), 'utf8');
const list = [...shell.slice(0, shell.indexOf('</head>')).matchAll(/<link rel="stylesheet" href="([\w-]+\.css)">/g)].map((m) => m[1]); let at = 0;
t('core.css holds every shared style file, whole and in order', list.length > 20 && list.every((f) => { const i = core.indexOf(strip(read(f)), at); if (i < 0) return false; at = i + 1; return true; }));
t('pages load core.css once, before phoenix.css, and no part of it twice', pages.filter((f) => html[f].includes('core.css')).length > 700 && pages.filter((f) => html[f].includes('core.css')).every((f) => html[f].split('href="core.css"').length === 2 && html[f].indexOf('core.css') < html[f].indexOf('phoenix.css') && !list.some((x) => html[f].includes(`href="${x}"`))));
t('nothing a page asks for is missing', pages.every((f) => [...html[f].matchAll(/(?:src|href)="((?:core|font|crest)[\w.-]*)"/g)].every((m) => has(m[1]))));
t('offline use keeps the files the pages use now', /PRECACHE = \[[^\]]*'fonts\.css', 'core\.css'[^\]]*'crest-md\.png'/.test(read('sw.js')));
fs.rmSync(out, { recursive: true });
done();
