import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';

const ASSET = /(<(?:script|link|img|source)\b[^>]*?\s(?:src|href)=")([^"?#:]+\.(?:css|js|png|jpe?g|webp|svg|ico))(")/g;

export function stampAssets(out) {
  const ids = new Map();
  const id = (f) => {
    if (!ids.has(f)) { const p = path.join(out, decodeURIComponent(f)); ids.set(f, fs.existsSync(p) && fs.statSync(p).isFile() ? createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 8) : ''); }
    return ids.get(f);
  };
  let refs = 0;
  for (const f of fs.readdirSync(out).filter((x) => x.endsWith('.html'))) {
    const p = path.join(out, f), h = fs.readFileSync(p, 'utf8');
    const next = h.replace(ASSET, (all, a, file, z) => { const v = id(file); if (!v) return all; refs++; return `${a}${file}?v=${v}${z}`; });
    if (next !== h) fs.writeFileSync(p, next);
  }
  return refs;
}
