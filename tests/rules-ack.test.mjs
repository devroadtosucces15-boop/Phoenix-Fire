import fs from 'node:fs';
import vm from 'node:vm';
import { call, env, login, sqlite } from './mock.mjs';
import { t, done } from './lib.mjs';

env.FEATURES = JSON.stringify({ ...JSON.parse(env.FEATURES), docs: 'public', notifications: 'members' });
const rd = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const owner = await login('1', ['own'], 'Boss'), mgr = await login('600', ['mgr'], 'Coach'), a = await login('500', [], 'Player One');
const meta = (k, v) => sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(k, String(v));
const rule = (title) => sqlite.prepare("INSERT INTO docs (area, title, body, by_id, by_name, at, version) VALUES ('rules', ?, 'Text', '600', 'Coach', ?, 1)").run(title, Date.now());
sqlite.prepare("DELETE FROM docs WHERE area = 'rules'").run(); rule('Never quit'); rule('Team first');
const saved = (v) => !!sqlite.prepare("SELECT 1 x FROM doc_acks WHERE user_id = '500' AND version = ?").get(v);
const publish = (v) => { meta('docs_release', 1); meta('rules_version', v); };

const classes = () => { const s = new Set(); return { s, add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)), contains: (x) => s.has(x), toggle(x, on) { (on ?? !s.has(x)) ? s.add(x) : s.delete(x); } }; };
class El {
  constructor() { this.classList = classes(); this.dataset = {}; this.html = ''; this.kids = []; this.on = {}; this.style = {}; }
  set innerHTML(v) { this.html = v; this.kids = [...v.matchAll(/class="clip-r" data-rid="([^"]+)"/g)].map((m) => { const r = new El(); r.dataset.rid = m[1]; r.classList.add('clip-r'); r.ck = Object.assign(new El(), { attrs: {}, setAttribute(k, x) { this.attrs[k] = x; } }); r.ck.row = r; return r; }); }
  get innerHTML() { return this.html; }
  querySelectorAll(s) { return s === '.clip-r' ? this.kids : []; }
  querySelector(s) { return s === '.clip-ck' ? this.ck : s === '[data-clipsave]' && this.html.includes('data-clipsave') ? { focus() {} } : null; }
  addEventListener(k, f) { this.on[k] = f; }
  removeAttribute() {} setAttribute() {} scrollIntoView() {}
}
const settle = (n = 30) => new Promise((r) => setTimeout(r, n));
async function open({ store = {}, down = false, api = true, token = a, slow = null } = {}) {
  const el = Object.fromEntries(['hbclip', 'cliplist', 'clipfoot', 'clipprog', 'hbdocs', 'hbps'].map((k) => [k, new El()])), toasts = [], sent = [], net = { down, slow };
  el.cliplist.innerHTML = '<li class="clip-r" data-rid="s1"><li class="clip-r" data-rid="s2">';
  el.hbclip.querySelector = (s) => el[s.slice(1)] ?? null;
  const pick = (s) => el[s.slice(1)] ?? null;
  const document = { getElementById: (id) => el[id] ?? null, querySelector: pick, querySelectorAll: () => [], addEventListener() {}, documentElement: { dataset: { motion: 'off' } } };
  const A = { token: 'x', session: { u: '500' }, ready: Promise.resolve(), call: async (path, opt) => {
    if (path === '/api/playstyle') return { sections: [] };
    if (opt) sent.push(JSON.parse(opt.body)); if (net.slow) await net.slow; if (net.down) throw new TypeError('Failed to fetch');
    const r = await call(token, path, opt ? JSON.parse(opt.body) : undefined); if (r.s >= 400) throw Object.assign(new Error(r.d.error), { status: r.s }); return r.d;
  } };
  const ctx = { document, location: { hash: '', hostname: 'x' }, history: {}, innerWidth: 1200, addEventListener() {}, matchMedia: () => ({ matches: true }), setTimeout, clearTimeout, console, Date, JSON,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, NorexMotion: { toast: (m, o) => toasts.push([m, o.kind]), skeleton() {}, land: (x, h, f) => { x.innerHTML = h; f?.(); } } };
  if (api) Object.assign(ctx, { NOREX_API: 'https://x', NorexAuth: A });
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(rd('next/static/clipboard.js'), ctx); vm.runInContext(rd('next/static/handbook.js'), ctx); await settle();
  const press = (hit) => el.hbclip.on.click({ target: { closest: hit } });
  const tickAll = async () => { for (const r of [...el.cliplist.kids]) if (r.classList.contains('active')) { press((s) => (s === '[data-ck]' ? { ...r.ck, closest: () => r } : null)); await settle(90); } };
  const save = async () => { press((s) => (s === '[data-clipsave]' ? {} : null)); await settle(); };
  return { el, foot: () => el.clipfoot.html, store, net, toasts, sent, tickAll, save };
}
const stamp = (p) => p.foot().includes('clip-stamp'), retry = (p) => p.foot().includes('Try again');

publish(3); let p = await open(); 
t('before any tick there is no stamp', !stamp(p) && p.el.cliplist.kids.length === 2);
let free; p.net.slow = new Promise((r) => { free = r; }); await p.tickAll();
t('all ticked but the server has not answered: it says saving, no stamp', !stamp(p) && p.foot().includes('Saving') && !saved(3));
free(); p.net.slow = null; await settle();
t('the server saved it: the stamp appears', stamp(p) && saved(3) && p.foot().includes('Version 3') && p.toasts.at(-1)[1] === 'ok');
t('the page says which version was read', p.sent.at(-1).version === 3);
p = await open({ store: p.store }); t('next visit: still stamped', stamp(p));

publish(4); p = await open(); p.net.down = true; await p.tickAll();
t('the save fails: no stamp, a reason and Try again', !stamp(p) && retry(p) && p.foot().includes('did not answer') && !saved(4));
const later = await open({ store: p.store });
t('coming back after a failed save: ticks kept, not stamped, one button to finish', !stamp(later) && later.foot().includes('data-clipsave') && later.el.hbclip.classList.contains('all'));
await later.save(); t('that button saves it', stamp(later) && saved(4));
sqlite.prepare("DELETE FROM doc_acks WHERE user_id = '500' AND version = 4").run();
p.net.down = false; await p.save(); t('Try again works on the same visit', stamp(p) && saved(4));

publish(5); p = await open(); publish(6); await p.tickAll();
t('the rules changed while reading: the old reading does not count for the new version', !stamp(p) && !saved(6) && !saved(5) && /changed while you were reading/.test(p.toasts.at(-1)[0]) && p.foot().includes('data-clipsave'));
await p.save(); t('and the new version can then be acknowledged', stamp(p) && saved(6) && p.sent.at(-1).version === 6);

meta('rules_version', 0); p = await open(); await p.tickAll();
t('no published rules version: never says acknowledged', !stamp(p) && p.foot().includes('nothing to acknowledge'));
publish(7); p = await open({ down: true }); await p.tickAll();
t('the docs never loaded: ticking the printed rules does not say acknowledged', !stamp(p) && retry(p));
p.net.down = false; await p.save(); t('Try again loads the real rules first', !stamp(p) && p.el.cliplist.kids[0].dataset.rid.startsWith('d') && !saved(7));
p = await open({ api: false }); await p.tickAll(); t('signed out: no stamp', !stamp(p) && p.foot().includes('Sign in'));

t('an older page that sends no version still works', (await call(a, '/api/docs/ack', {})).s === 200 && saved(7));
t('the server refuses a stale version', (await call(mgr, '/api/docs/ack', { version: 2 })).s === 409);
t('the button is at least 48 px and full width on a phone', /\.clip-ask \.btn\{min-height:48px;width:100%\}/.test(rd('next/static/hubx.css')));
done();
