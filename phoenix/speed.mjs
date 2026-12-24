// Page load speed: the last pass over the built site (called by phoenix/build.mjs). It changes how files are delivered, never what a page shows.
// Prepared files (pictures, fonts) sit in phoenix/speed/; they are made from the art in phoenix/overlay/. Guarded by tests/speed.test.mjs.
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'speed');
const copy = (out, name, as = name) => fs.copyFileSync(path.join(SRC, name), path.join(out, as));
// A prepared picture is used only while the art it was made from is unchanged (phoenix/speed/made-from.json). New crest art in phoenix/overlay/ shows at once, just heavier, until the picture is made again.
const MADE_FROM = JSON.parse(fs.readFileSync(path.join(SRC, 'made-from.json'), 'utf8'));
export const current = (name, art = path.join(SRC, '..', 'overlay')) => crypto.createHash('sha256').update(fs.readFileSync(path.join(art, MADE_FROM[name].art))).digest('hex') === MADE_FROM[name].sha256;
const usable = (name) => { const ok = current(name); if (!ok) console.warn(`phoenix: ${MADE_FROM[name].art} changed, so ${name} is out of date and the original is used. Make it again (phoenix/speed/README.md)`); return ok; };

// the service worker keeps a short list of files for offline use: it names the files the pages use now
const offline = (out, from, to) => { const f = path.join(out, 'sw.js'); if (fs.existsSync(f)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(from, to)); };

// 1. The big crest: same 892 x 940 picture as AVIF. A browser without AVIF falls back to crest-lg.png.
const heroCrest = {
  when: () => usable('crest-lg.avif'),
  files: (out) => copy(out, 'crest-lg.avif'),
  page: (h) => h.replace(/(<img[^>]*\ssrc=")crest-lg\.png"/g, `$1crest-lg.avif" onerror="this.onerror=null;this.src='crest-lg.png'"`),
};

// 2. The 64 to 120 px crest spots used the 700 px original. 360 px is still three dots per pixel there. crest.png itself stays for the share pictures and embeds.
const midCrest = {
  when: () => usable('crest-md.png'),
  files: (out) => { copy(out, 'crest-md.png'); offline(out, "'crest.png'", "'crest-md.png'"); },
  page: (h) => h.replace(/(<img[^>]*\ssrc=")crest\.png"/g, '$1crest-md.png"'),
};

// 3. Inter and Oswald come from the site itself instead of two Google servers: same files, same weights, every alphabet Google offers (each loads only when a name needs it).
const GOOGLE = /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com"><link href="https:\/\/fonts\.googleapis\.com\/css2\?family=Inter:wght@400;500;600;700&(?:amp;)?family=Oswald:wght@500;600;700&(?:amp;)?display=swap" rel="stylesheet">/g;
const ownFonts = {
  files: (out) => { for (const f of fs.readdirSync(SRC)) if (/^font-|^fonts\.css$/.test(f)) copy(out, f); },
  page: (h) => h.replace(GOOGLE, '<link rel="preload" href="font-inter-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="font-oswald-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="fonts.css">'),
};

// 4. The 25 style files every page loads, joined in the same order into core.css. Page extras and phoenix.css still load after it; a page with another set keeps its own list.
const noNotes = (css) => css.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|url\((?!['"])[^)]*\))|\/\*[\s\S]*?\*\//g, (m, keep) => keep || ''); // the developer notes stay in the source files
const oneCss = {
  core: null,
  files(out) { const h = fs.readFileSync(path.join(out, 'results.html'), 'utf8'); this.core = [...h.matchAll(/<link rel="stylesheet" href="([a-z0-9-]+\.css)">/g)].map((m) => m[1]).filter((f) => f !== 'phoenix.css' && f !== 'fonts.css');
    fs.writeFileSync(path.join(out, 'core.css'), this.core.map((f) => noNotes(fs.readFileSync(path.join(out, f), 'utf8'))).join('\n')); offline(out, "'style.css'", "'fonts.css', 'core.css'"); },
  page(h) { const tags = this.core.map((f) => `<link rel="stylesheet" href="${f}">`); let at = -1; for (const t of tags) { const i = h.indexOf(t); if (i <= at) return h; at = i; }
    if (/<style|rel="stylesheet"/.test(tags.reduce((x, t) => x.replace(t, ''), h.slice(h.indexOf(tags[0]), at + tags.at(-1).length)))) return h; // something else sits between them: the order matters, so leave the page alone
    tags.forEach((t, i) => { h = h.replace(t, i ? '' : '<link rel="stylesheet" href="core.css">'); }); return h; },
};

const STEPS = [heroCrest, midCrest, ownFonts, oneCss];
export function speed(out) {
  const steps = STEPS.filter((s) => !s.when || s.when());
  for (const s of steps) s.files(out);
  let n = 0;
  for (const f of fs.readdirSync(out).filter((x) => x.endsWith('.html'))) {
    const p = path.join(out, f), h = fs.readFileSync(p, 'utf8'); let t = h;
    for (const s of steps) if (s.page) t = s.page(t, f);
    if (t !== h) { fs.writeFileSync(p, t); n++; }
  }
  return n;
}
