import fs from 'node:fs';
import vm from 'node:vm';
import { call, env, login, sqlite } from './mock.mjs';
import { t, done } from './lib.mjs';
import { resolveLink } from '../next/lib/linkmap.mjs';

env.FEATURES = JSON.stringify({ ...JSON.parse(env.FEATURES), events: 'public', matchNight: 'members', notifications: 'members', profiles: 'members' });
const MIN = 60e3, rd = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const mgr = await login('600', ['mgr'], 'Coach'), a = await login('500', [], 'Player One'), b = await login('501', [], 'Player Two'), c = await login('502', [], 'Player Three');
const d0 = new Date(Date.now() + 3 * 864e5);
const id = (await call(mgr, '/api/events', { type: 'league', date: d0.toISOString().slice(0, 10), time: d0.toISOString().slice(11, 16), tz: 'UTC', duration: 60 })).d.id;
const put = (mins, { lineup = { 500: 'LCB', 501: 'GK' }, at = Date.now() - MIN, opened = null } = {}) => sqlite.prepare('UPDATE events SET start = ?, lineup = ?, lineup_at = ?, checkin_opened_at = ? WHERE id = ?').run(Math.round(Date.now() + mins * MIN), lineup && JSON.stringify(lineup), at, opened, id);
sqlite.prepare('UPDATE users SET name = ? WHERE id = ?').run('Player <Two>', '501');
const get = async (who = a) => (await call(who, '/api/events')).d;
const ev = async (who) => (await get(who)).events.find((e) => e.id === id);
const phase = async (...x) => { put(...x); return (await ev()).checkin; };

t('the answer says which step the night is at, and when check-in opens and closes', (await phase(180)).phase === 'waiting');
let e = await ev(); t('opens an hour before the start and closes 30 minutes before it', e.start - e.checkin.opensAt === 60 * MIN && e.start - e.checkin.closesAt === 30 * MIN);
t('no lineup yet', (await phase(50, { at: null })).phase === 'lineup');
t('lineup posted: check-in is open', (await phase(50)).phase === 'checkin');
t('closed 30 minutes before the start', (await phase(20)).phase === 'closed');
const early = await phase(100, { opened: Date.now() - 1000 }); e = await ev();
t('a manager can open it early, and then it closes at the start', early.phase === 'checkin' && e.checkin.closesAt === e.start);
t('under way', (await phase(-10)).phase === 'live');

class Hero {
  constructor() { this.html = ''; this.on = {}; this.kids = {}; this.shown = true; }
  set innerHTML(v) { this.html = v; this.kids = {}; } get innerHTML() { return this.html; }
  addEventListener(k, f) { this.on[k] = f; }
  insertAdjacentHTML(_, h) { this.html = h + this.html; }
  querySelector(s) {
    const hit = { '.mn-lu': 'class="mn-lu"', '#mncd': 'id="mncd"', '[data-cd]': 'data-cd=', '#mnci': 'id="mnci"' }[s];
    if (!hit || !this.html.includes(hit)) return null;
    const cd = this.html.match(/data-cd="(\d+)"/);
    return this.kids[s] ??= { isConnected: true, textContent: '', dataset: { cd: cd?.[1] }, listeners: {}, open: this.html.includes('mn-lu" open'), addEventListener(k, f) { this.listeners[k] = f; }, focus() { this.focused = true; } };
  }
}
const settle = () => new Promise((r) => setTimeout(r, 40));
async function page(token, uid, { wide = false } = {}) {
  const hero = new Hero(), toasts = [], timers = [], calls = [], docOn = {}, rest = {}; let down = false;
  const doc = { hidden: false, body: {}, addEventListener(k, f) { docOn[k] = f; }, querySelectorAll: () => [], querySelector: (s) => (s === '#mnhero' ? hero : s.startsWith('#mn') && !['#mncd', '#mnci'].includes(s) ? (rest[s] ??= Object.assign(new Hero(), { querySelector: () => ({ addEventListener() {} }), querySelectorAll: () => [] })) : hero.querySelector(s)) };
  const A = { token: 'x', session: { u: uid }, call: async (path, opt) => {
    calls.push([path, opt?.body]); if (down) throw new TypeError('Failed to fetch');
    if (!path.startsWith('/api/events')) return new Promise(() => {});
    const r = await call(token, path, opt?.body ? JSON.parse(opt.body) : undefined);
    if (r.s >= 400) throw Object.assign(new Error(r.d.error), { status: r.s }); return r.d;
  } };
  const ctx = { document: doc, NOREX_API: 'https://x', NorexAuth: A, NorexMotion: { toast: (m, o) => toasts.push([m, o.kind]) }, matchMedia: () => ({ matches: wide }), setInterval: () => 1, clearInterval() {}, setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout: (n) => { if (n && timers[n - 1]) timers[n - 1].off = true; }, console, Date, Intl, JSON, Math };
  ctx.window = ctx; vm.runInNewContext(rd('next/static/matchnight.js'), ctx); await settle();
  const press = async (on) => { const btn = { disabled: false, dataset: { ci: String(id), on: on ? '1' : '0' } }; hero.on.click({ target: { closest: (s) => (s === '[data-ci]' ? btn : null) } }); await settle(); return btn; };
  return { hero, toasts, timers, calls, doc, docOn, press, setDown: (v) => { down = v; }, due: () => timers.filter((x) => !x.off).at(-1) };
}
const has = (p, s) => p.hero.html.includes(s), button = (p) => /data-ci="\d+" data-on="1"/.test(p.hero.html);

put(50); let p = await page(a, '500');
t('in the lineup: your spot, the closing time and one Check in button on the match card', button(p) && has(p, '<b class="num">LCB</b>') && has(p, 'You are in the lineup') && has(p, 'Closes at') && p.hero.html.includes(`data-cd="${(await ev()).checkin.closesAt}"`));
t('the button comes before the I am in / Maybe / Can not switch', p.hero.html.indexOf('data-ci=') < p.hero.html.indexOf('mn-sw'));
t('the lineup lists every player by line, with who is still to check in', has(p, '>0</b> of <b class="num">2</b> checked in') && has(p, 'Goalkeeper') && has(p, 'Defence') && !has(p, '<h4>Attack') && has(p, 'Player One (you)'));
t('names are escaped', !has(p, 'Player <Two>') && has(p, 'Player &lt;Two&gt;'));
await p.press(true);
t('pressing it checks you in on the server, then the card says so', (await ev()).checkins.some((x) => x.id === '500') && has(p, "You're checked in") && !button(p) && has(p, '>1</b> of <b class="num">2</b> checked in') && p.toasts.at(-1)[1] === 'ok');
await p.press(false);
t('undo works while check-in is open', !(await ev()).checkins.length && button(p));

p.setDown(true); let btn = await p.press(true);
t('no answer from the server: nothing claims success and you can press again', button(p) && !btn.disabled && p.toasts.at(-1)[1] === 'err' && !(await ev()).checkins.length);
p.setDown(false); put(20); await p.press(true);
t('closed while the page was open: the server reason is shown and the card catches up', p.toasts.at(-1)[1] === 'err' && /30 minutes/.test(p.toasts.at(-1)[0]) && !button(p) && has(p, 'Check-in is closed'));

put(50); p = await page(c, '502');
t('not in the lineup: it says so and offers no button', !button(p) && has(p, 'you are not in it'));
put(50, { at: null }); p = await page(a, '500');
t('a draft lineup is never shown, nor your spot in it', !has(p, 'LCB') && !has(p, 'mn-lu') && has(p, 'The lineup is on its way'));
const next = p.due(); t('the card looks again by itself while the lineup is awaited', next.ms <= 30e3);
put(50); next.f(); await settle();
t('the lineup is posted: the button appears without a reload', button(p));
put(180); p = await page(a, '500');
t('hours before: a quiet line, no button, and it looks again every five minutes', !button(p) && has(p, 'Check-in is not open yet') && p.due().ms === 5 * MIN);
p.doc.hidden = true; const n = p.calls.length; p.due().f(); await settle();
t('a page in the background asks the server nothing', p.calls.length === n);
p.doc.hidden = false; put(50); p.docOn.visibilitychange(); await settle();
t('coming back to the page brings it up to date', button(p));
put(50); await call(a, '/api/events/checkin', { id }); put(20); p = await page(a, '500');
t('checked in and closed: no undo that could not be taken back', has(p, "You're checked in") && !has(p, 'data-ci='));
put(-10); p = await page(a, '500'); t('under way: no button, and the page stops asking the server until the end', p.due().ms > 60 * MIN - 11 * MIN && !has(p, 'data-ci=') && has(p, 'under way'));
put(50); p = await page(a, '500', { wide: true }); t('the lineup is open on a computer and folded on a phone', has(p, 'class="mn-lu" open') && !(await page(a, '500')).hero.html.includes('class="mn-lu" open'));
const F = env.FEATURES; env.FEATURES = JSON.stringify({ ...JSON.parse(F), matchNight: 'off' }); p = await page(a, '500'); env.FEATURES = F;
t('match night switched off: no check-in on the page', !has(p, 'id="mnci"') && has(p, 'mn-sw'));

t('a match alert opens on the match card, not the week below it', resolveLink('members.html#schedule-12') === 'hub-matchnight.html#mnhero' && rd('next/pages/hub.mjs').includes('id="mnhero"'));
const css = rd('next/static/hubx.css');
t('the button is at least 54 px tall and full width on a phone; the layout follows the card, not the screen', /\.mn-ci \.btn\{[^}]*width:100%;min-height:54px/.test(css) && css.includes('@container (min-width:640px){.mn-ci{'));
done();
