import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './mock.mjs';
import { t, done } from './lib.mjs';

const dir = path.join(ROOT, 'bot');
const files = fs.readdirSync(dir).filter((f) => /\.(js|mjs)$/.test(f) && !/\.gen\.js$/.test(f));
export function codeOnly(s) {
  let out = '', i = 0, last = '';
  const stack = [];
  const text = () => {
    while (i < s.length) {
      if (s[i] === '\\') { i += 2; continue; }
      if (s[i] === '`') { i++; out += '``'; last = '`'; return; }
      if (s[i] === '$' && s[i + 1] === '{') { i += 2; stack.push(0); out += ' ('; last = '('; return; }
      i++;
    }
  };
  while (i < s.length) {
    const c = s[i], two = s.slice(i, i + 2);
    if (two === '//') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (two === '/*') { i = s.indexOf('*/', i + 2) + 2; if (i < 2) break; continue; }
    if (c === "'" || c === '"') { i++; while (i < s.length && s[i] !== c) i += s[i] === '\\' ? 2 : 1; i++; out += "''"; last = "'"; continue; }
    if (c === '`') { i++; text(); continue; }
    if (c === '/' && (/[(,=:[!&|?{};+\-*%<>~^]/.test(last) || last === '' || /(?:^|[^\w$])(?:return|typeof|case|in|of)\s*$/.test(out.slice(-12)))) {
      i++; let cls = false;
      while (i < s.length && (cls || s[i] !== '/')) { if (s[i] === '\\') i++; else if (s[i] === '[') cls = true; else if (s[i] === ']') cls = false; i++; }
      i++; while (/[a-z]/.test(s[i] ?? '')) i++;
      out += "''"; last = "'"; continue;
    }
    if (stack.length && c === '{') stack[stack.length - 1]++;
    if (stack.length && c === '}') { if (stack[stack.length - 1] === 0) { stack.pop(); i++; out += ') '; last = ')'; text(); continue; } stack[stack.length - 1]--; }
    out += c; if (!/\s/.test(c)) last = c; i++;
  }
  return out;
}
const src = Object.fromEntries(files.map((f) => [f, codeOnly(fs.readFileSync(path.join(dir, f), 'utf8'))]));
const exported = new Map();
for (const f of files) for (const m of src[f].matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/g)) if (!exported.has(m[1])) exported.set(m[1], f);

export function missingImports(code, self, names = exported) {
  const out = [];
  for (const [name, from] of names) {
    if (from === self) continue;
    const n = name.replace(/\$/g, '\\$');
    if (!new RegExp(`(?<![\\w$.])${n}\\s*\\(`).test(code)) continue;
    const known = new RegExp(`import[^;]*[{,\\s]${n}[\\s,}][^;]*from|(?:const|let|var|function\\*?|class)\\s+${n}\\b|(?:const|let|var)\\s*[{\\[][^=;]*\\b${n}\\b[^=;]*[}\\]]\\s*=|[({,]\\s*${n}\\s*[,)}=]|(?:^|[\\n;{}])\\s*(?:async\\s+)?${n}\\s*\\([^)\\n]*\\)\\s*\\{|\\b${n}\\s*=>`).test(code);
    if (!known) out.push(`${self}: ${name} (from ${from})`);
  }
  return out;
}
const missing = files.flatMap((f) => missingImports(src[f], f));
t(`every bot function that is called is imported or defined in that file${missing.length ? `: ${missing.join('; ')}` : ''}`, missing.length === 0);
t('the check catches a dropped import', missingImports(src['worker.js'].replace('refreshActiveEventPosts, ', ''), 'worker.js').some((x) => /refreshActiveEventPosts/.test(x)));
done();
