// Makes the light crest pictures again after the art in phoenix/overlay/ changed. Needs sharp, installed in the folder you run it from (the site itself needs no packages).
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const sharp = createRequire(path.join(process.cwd(), 'x.js'))('sharp');
const here = path.dirname(fileURLToPath(import.meta.url)), art = (f) => path.join(here, '..', 'overlay', f), small = { palette: true, quality: 100, effort: 10, dither: 1 };
await sharp(art('crest-lg.png')).avif({ quality: 62, effort: 7, chromaSubsampling: '4:4:4' }).toFile(path.join(here, 'crest-lg.avif'));
await sharp(art('crest.png')).resize(360, null, { kernel: 'lanczos3' }).png(small).toFile(path.join(here, 'crest-md.png'));
if (fs.statSync(art('crest-sm.png')).size > 30000) fs.writeFileSync(art('crest-sm.png'), await sharp(fs.readFileSync(art('crest-sm.png'))).png(small).toBuffer()); // the logo on every page: same picture, repacked in place
const from = { 'crest-lg.avif': 'crest-lg.png', 'crest-md.png': 'crest.png' };
fs.writeFileSync(path.join(here, 'made-from.json'), JSON.stringify(Object.fromEntries(Object.entries(from).map(([k, f]) => [k, { art: f, sha256: crypto.createHash('sha256').update(fs.readFileSync(art(f))).digest('hex') }])), null, 2));
for (const f of Object.keys(from)) console.log(f, Math.round(fs.statSync(path.join(here, f)).size / 1024) + ' KB');
