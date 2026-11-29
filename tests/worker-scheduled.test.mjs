// The 10-minute timer crashed on every tick from 2026-11-27 to 2026-11-29 because bot/worker.js called once() without
// importing it ("once is not defined"): reminders, live checks and post refreshes all stopped. This guards the timer:
// every helper the scheduled handler calls by bare name must be imported or defined in the file.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../bot/worker.js', import.meta.url), 'utf8');
const start = src.indexOf('async scheduled('), end = src.indexOf('async fetch(', start);
assert.ok(start > 0 && end > start, 'found the scheduled handler');
const body = src.slice(start, end);
const imported = new Set([...src.matchAll(/import\s*\{([^}]+)\}\s*from/g)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop())).filter(Boolean));
const declared = new Set([...src.matchAll(/(?:function|const|let|var)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
const called = new Set([...body.matchAll(/(?<![.\w$])([a-z][A-Za-z0-9_$]*)\(/g)].map((m) => m[1]));
const skip = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'await', 'typeof', 'new', 'job', 'make', 'scheduled', 'load', 'fetch', 'setTimeout', 'parseInt', 'parseFloat', 'encodeURIComponent', 'decodeURIComponent', 'async']);
const missing = [...called].filter((n) => !skip.has(n) && !imported.has(n) && !declared.has(n) && !(n in globalThis));
assert.deepEqual(missing, [], `the scheduled handler calls helpers that are neither imported nor defined: ${missing.join(', ')}`);
assert.ok(imported.has('once') && imported.has('refreshActiveEventPosts'), 'once() and refreshActiveEventPosts() are imported');
console.log('  ✓ every helper the 10-minute timer calls is imported or defined');
console.log('All 1 tests passed.');
