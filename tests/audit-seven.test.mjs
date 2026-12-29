import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { call, env, login, sqlite } from './mock.mjs';
import { page, settle } from './minidom.mjs';
import { t, tt, done } from './lib.mjs';

env.FEATURES = JSON.stringify({ ...JSON.parse(env.FEATURES), docs: 'public', notifications: 'members', scouting: 'members', suggestions: 'members', ideas: 'members' });
const rd = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const owner = await login('111', [], 'Boss'), mgr = await login('600', ['mgr'], 'Coach'), a = await login('500', [], 'Player One');
const run = (p, ...files) => { for (const f of files) vm.runInContext(rd('next/static/' + f), p.ctx, { filename: f }); };
const boot = (body, { token = a, role = 'member', extra = {}, ...o } = {}) => {
  const p = page(body, o); p.toasts = []; p.sent = []; p.down = null; p.slow = null;
  const A = { token: 'x', session: { u: '500', n: 'Player One' }, role, ccRole: role, as: role === 'member' ? 'member' : 'owner', realAs: role === 'member' ? 'member' : 'owner', viewAs: '', name: 'Player One', features: [], ready: Promise.resolve(), call: async (q, opt) => {
    if (opt?.method === 'POST') { p.sent.push([q, JSON.parse(opt.body)]); if (p.slow) await p.slow; if (p.down) throw p.down; }
    const r = await call(token, q, opt?.body ? JSON.parse(opt.body) : undefined); if (r.s >= 400) throw Object.assign(new Error(r.d.error), { status: r.s }); return r.d;
  }, ...extra };
  Object.assign(p.ctx, { NOREX_API: 'https://api.test', NorexAuth: A, NorexMotion: { submit: (b, f) => f(), toast: (m, x) => p.toasts.push([m, x?.kind]), skeleton() {}, off: () => true, land: (x, h, f) => { x.innerHTML = h; f?.(); } }, PhoenixNotices: { toast: (m, bad) => p.toasts.push([m, bad ? 'err' : 'ok']) }, PhoenixLinks: { resolve: (l) => (/^https:/.test(l) ? l : l.replace('members.html#', 'hub.html#')) }, confirm: () => true, prompt: () => null });
  vm.createContext(p.ctx); p.A = A; return p;
};
const lost = () => new TypeError('Failed to fetch');
const answer = async (p, word) => { const b = p.$$('.ph-dialog-btn').find((x) => x.textContent === word); b.click(); await settle(260); };
const asked = (p) => !!p.$('.ph-dialog:not(.out)');

console.log('\nBell');
{
  const long = 'Match kit changes from Friday. ' + 'Everyone wears the third shirt until further notice. '.repeat(5) + 'LAST WORDS';
  const add = (title, body, link, ack, at) => sqlite.prepare("INSERT INTO notifications (user_id, type, icon, title, body, link, ack, at, on_site) VALUES ('500', 'announce', '📣', ?, ?, ?, ?, ?, 1)").run(title, body, link, ack, at).lastInsertRowid;
  const due = Number(add('Kit <b>change</b>', long, null, 1, Date.now() - 9e6)); add('RSVP open', 'Say if you play', 'hub-matchnight.html', 0, Date.now() - 1000);
  const p = boot('<header class="bar"><div class="wrap"></div></header>'); run(p, 'header.js'); await settle(60);
  p.ctx.PhoenixBell.open(); await settle(60);
  const row = () => p.$(`.hdr-bellp [data-nid="${due}"]`), acked = () => !!sqlite.prepare('SELECT ack_at FROM notifications WHERE id = ?').get(due).ack_at;
  t('the older announcement that needs an OK sits on top, and the header says so', p.$$('.hdr-bellp .bl li')[0].contains(row()) && p.$('.hdr-bellp .bh').textContent.includes('1 needs your OK'));
  t('closed, the text is short; the title is written as text, not as code', !p.$('.hdr-bellp').textContent.includes('LAST WORDS') && row().textContent.includes('Kit <b>change</b>'));
  row().click(); await settle(40);
  t('a tap opens the full text with its own Got it, and does not count as an OK', p.$('.hdr-bellp').textContent.includes('LAST WORDS') && !!p.$(`[data-ack="${due}"]`) && !acked() && row().getAttribute('aria-expanded') === 'true');
  t('read but not OK’d: the bell keeps its dot', !p.$('.hdr-bell .hdr-n').hidden);
  p.down = lost(); p.$('[data-ack]').click(); await settle(40);
  t('the server does not answer: nothing is acknowledged, Got it stays and says why', !acked() && !!p.$('[data-ack]') && !p.$('[data-ack]').disabled && /Not saved/.test(p.toasts.at(-1)[0]) && p.toasts.at(-1)[1] === 'err');
  p.down = null; p.$('[data-ack]').click(); await settle(80);
  t('Got it saves on the server, then the button gives way to Acknowledged', acked() && !p.$('[data-ack]') && p.$('.hdr-bellp').textContent.includes('Acknowledged') && !p.$('.hdr-bellp .bh').textContent.includes('your OK'));
  t('a short alert with a page still goes straight to it', p.$$('.hdr-bellp .bl a.bi').some((x) => x.href.includes('hub-matchnight.html')));
}

console.log('\nRecommend a player');
{
  const src = rd('next/pages/club.mjs'), at = src.indexOf('<form class="panel" id="scform"'), form = src.slice(at, src.indexOf('</form>', at) + 7).replace(/\$\{\(cfg\.recruitment[\s\S]*?\.join\(''\)\}/, '<option>GK</option><option>ST</option>').replace(/\$\{\['PS5'[\s\S]*?\.join\(''\)\}/, '<option>PS5</option><option>Xbox</option><option>PC</option>');
  const open = async (o) => { const p = boot(form + '<div id="sclist"></div>', o); run(p, 'scouting.js'); await settle(40); return p; };
  const fill = (p, v) => { for (const [k, x] of Object.entries(v)) p.$(`[name="${k}"]`).type_(x); }, send = async (p) => { p.$('[type=submit]').click(); await settle(60); }, msg = (p) => p.$('#scmsg').textContent;
  const rows = () => sqlite.prepare("SELECT ea_id, platform, positions, note FROM trials WHERE by_id = '500' AND source = 'scout'").all();
  t('the page itself has no fake success and no sample players', !/Nothing is sent|Sample player|onsubmit/.test(src.slice(src.indexOf('export function scouting'))));
  const p = await open(); t('nothing sent yet: it says so', /No recommendations from you yet/.test(p.$('#sclist').textContent));
  fill(p, { ea: 'KeeperX' }); await send(p); t('a missing answer is named and nothing leaves the page', msg(p) === 'Pick a platform.' && !p.sent.length && p.doc.activeElement.name === 'platform');
  fill(p, { platform: 'PS5', position: 'GK', note: 'Calm in goal' }); p.down = lost(); await send(p);
  t('the server does not answer: no success, the text is kept, the button works again', /^Not sent/.test(msg(p)) && !rows().length && p.$('[name=note]').value === 'Calm in goal' && !p.$('[type=submit]').disabled);
  p.down = null; await send(p);
  t('sent: the managers’ list has the tip', rows().length === 1 && rows()[0].ea_id === 'KeeperX' && rows()[0].platform === 'PS5' && rows()[0].positions === '["GK"]' && rows()[0].note === 'Calm in goal');
  t('then it says Sent, clears the form and lists the tip with its stage', /^Sent\./.test(msg(p)) && p.$('[name=ea]').value === '' && /KeeperX/.test(p.$('#sclist').textContent) && /Tip received/.test(p.$('#sclist').textContent));
  fill(p, { ea: 'keeperx', platform: 'PS5', position: 'GK', note: 'Again please' }); await send(p); t('a player already on the list: the server’s reason is shown', /already on the managers' list/.test(msg(p)) && rows().length === 1);
  const again = await open(); t('next visit: my own tips are listed', /KeeperX/.test(again.$('#sclist').textContent));
  const other = await open({ token: mgr }); t('someone else does not see my tips', !/KeeperX/.test(other.$('#sclist').textContent));
  const local = await open({ extra: { token: null } }); fill(local, { ea: 'A1' }); await send(local); t('a copy with no server never claims it was sent', /^Not sent/.test(msg(local)));
}

console.log('\nBot settings');
{
  const open = async () => { const p = boot('<div id="ccLive"></div>', { token: owner, role: 'owner', url: 'https://x.test/staff-controlcenter.html#settings' }); run(p, 'dialogs.js', 'ccui.js', 'ccsettings.js', 'controlcenter.js'); await settle(120); p.ctx.PFCC.go('settings'); await settle(120); return p; };
  const f = (p, area, name) => p.$(`[data-cs-form="${area}"] [name="${name}"]`), saveOf = (p, area) => p.$(`[data-cs-form="${area}"] [type=submit]`);
  const stored = async (area) => (await call(owner, '/api/controlcenter/settings')).d.areas[area].value;
  const p = await open(); t('the panel opens with its cards', !!f(p, 'rush', 'pauseMin') && !!f(p, 'matchAlert', 'loseBy'));
  f(p, 'tools', 'welcomeText').type_('Half typed welcome'); f(p, 'rush', 'pauseMin').type_('17'); f(p, 'matchAlert', 'loseBy').type_('6');
  let free; p.slow = new Promise((r) => { free = r; }); saveOf(p, 'matchAlert').click(); await settle(20);
  t('while one card saves, only its own button is locked', saveOf(p, 'matchAlert').disabled && !saveOf(p, 'rush').disabled && !saveOf(p, 'tools').disabled);
  t('and nothing typed anywhere has gone', f(p, 'tools', 'welcomeText').value === 'Half typed welcome' && f(p, 'rush', 'pauseMin').value === '17' && f(p, 'matchAlert', 'loseBy').value === '6');
  f(p, 'tools', 'welcomeText').type_('Half typed welcome, longer'); free(); p.slow = null; await settle(80);
  t('saved: the server has it, the other two cards keep their edits', String((await stored('matchAlert')).loseBy) === '6' && f(p, 'tools', 'welcomeText').value === 'Half typed welcome, longer' && f(p, 'rush', 'pauseMin').value === '17');
  t('the cursor stays in the box being typed in', p.doc.activeElement === f(p, 'tools', 'welcomeText'));
  p.down = lost(); saveOf(p, 'rush').click(); await settle(60);
  t('a failed save keeps what was typed, frees the button and says so', f(p, 'rush', 'pauseMin').value === '17' && !saveOf(p, 'rush').disabled && saveOf(p, 'rush').textContent === 'Save' && p.toasts.at(-1)[1] === 'err');
  p.down = null; const leaving = () => p.fire('beforeunload').defaultPrevented; t('leaving the page now warns', leaving());
  p.ctx.PFCC.go('access'); await settle(20); p.ctx.PFCC.go('settings'); await settle(40); t('looking at another panel and coming back keeps the edits', f(p, 'rush', 'pauseMin').value === '17');
  saveOf(p, 'rush').click(); await settle(80); saveOf(p, 'tools').click(); await settle(80);
  t('once both are saved nothing is pending', (await stored('rush')).pauseMin === 17 && (await stored('tools')).welcomeText === 'Half typed welcome, longer' && !leaving());
  p.$('[data-cs-rtadd]').click(); f(p, 'matchAlert', 'loseBy').type_('4'); saveOf(p, 'matchAlert').click(); await settle(80); t('an unsaved routing rule survives another card’s save', p.$$('tr[data-rt]').length === (await stored('routes')).rules.length + 1);
  const n = p.$$('[data-prize]').length; p.$('[data-cs-prizeadd]').click(); p.$$('[data-prize]').at(-1).querySelector('[name=pn]').type_('Captain for a day'); f(p, 'matchAlert', 'loseBy').type_('5'); saveOf(p, 'matchAlert').click(); await settle(80);
  t('a new prize row survives another card’s save', p.$$('[data-prize]').length === n + 1 && p.$$('[data-prize]').at(-1).querySelector('[name=pn]').value === 'Captain for a day');
}

console.log('\nUnsaved work');
{
  const p = boot('<div id="ccLive"></div>', { token: owner, role: 'owner', url: 'https://x.test/staff-controlcenter.html#command' }); run(p, 'dialogs.js', 'ccui.js', 'ccsettings.js', 'controlcenter.js'); await settle(120);
  const edits = () => p.$$('[data-edit]'), openKey = () => p.$('[data-form]')?.dataset.form, [one, two] = edits().map((x) => x.dataset.edit), tapEdit = (k) => p.$(`[data-edit="${k}"]`).click();
  tapEdit(one); await settle(60); t('an output card opens; nothing changed yet, so another opens without a question', openKey() === one && (tapEdit(two), await settle(60), openKey() === two && !asked(p)));
  tapEdit(one); await settle(60); p.$('[data-reply]').type_('private'); await settle(20); tapEdit(two); await settle(40);
  t('with a change made, opening another card asks first', asked(p) && openKey() === one);
  t('the safe answer is the one in focus', p.$('.ph-dialog [data-focus]').textContent === 'Keep editing');
  await answer(p, 'Keep editing'); t('Keep editing keeps the card and the change', openKey() === one && p.ctx.PhoenixDialog.dirty('output'));
  p.$('[data-close]').click(); await settle(20); t('Cancel asks too', asked(p)); await answer(p, 'Discard'); await settle(260); t('Discard drops it', !openKey() && !p.ctx.PhoenixDialog.dirty());
}
{
  let html = ''; (await import('../next/pages/hub.mjs')).default((f, h) => { if (f === 'staff-controlcenter.html') html = h; }); const { manifestJs } = await import('../next/lib/staffmanifest.mjs');
  const p = boot(html.slice(html.indexOf('>', html.indexOf('<body')) + 1, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, ''), { token: owner, role: 'owner', url: 'https://x.test/staff-controlcenter.html#cmds' });
  vm.runInContext(manifestJs(), p.ctx); const tools = p.ctx.PFStaffManifest.tools, of = (m) => tools.find((x) => x.module === 'controlcenter:' + m).id, cmd = of('command'), auto = of('automated');
  p.loc.hash = '#' + cmd; run(p, 'dialogs.js', 'ccui.js', 'ccsettings.js', 'controlcenter.js', 'ccshell.js'); await settle(200);
  const shown = () => p.$('.cx-nav[aria-current="page"]')?.dataset.tool; t('sidebar: the tool in the address opens', shown() === cmd);
  p.$('[data-edit]').click(); await settle(60); p.$('[data-reply]').type_('private'); p.loc.hash = '#' + auto; await settle(40);
  t('sidebar: moving to another tool with an unsaved output asks first, and nothing moves yet', asked(p) && shown() === cmd && !!p.$('[data-form]') && p.loc.hash === '#' + cmd);
  await answer(p, 'Keep editing'); t('sidebar: Keep editing stays, with the change', shown() === cmd && p.$('[data-reply]').value === 'private' && p.loc.hash === '#' + cmd);
  p.loc.hash = '#' + auto; await settle(40); await answer(p, 'Discard'); await settle(120); t('sidebar: Discard moves on, and the address follows', shown() === auto && p.loc.hash === '#' + auto && !p.$('[data-form]'));
  p.loc.hash = '#' + cmd; await settle(60); t('sidebar: with nothing unsaved it moves without a question', shown() === cmd && !asked(p));
}
{
  const c = boot('<div id="ctLive" hidden></div>', { token: owner, role: 'owner' }); run(c, 'dialogs.js', 'content.js'); await settle(80);
  c.$('[data-doc="new"]').click(); c.$('[data-doc="cancel"]').click(); t('an empty new doc closes without a question', !asked(c) && !c.$('[data-doc-form]'));
  c.$('[data-doc="new"]').click(); c.$('[name=title]').type_('Kit rules'); c.$('[name=body]').type_('Wear the third shirt'); c.$('[data-tab="week"]').click(); await settle(60); c.$('[data-tab="docs"]').click(); await settle(40);
  t('another tab and back: the half-written doc is still there', c.$('[name=title]').value === 'Kit rules' && c.$('[name=body]').value === 'Wear the third shirt');
  t('leaving the page warns', c.fire('beforeunload').defaultPrevented); c.$('[data-doc="cancel"]').click(); await settle(20); t('Cancel asks before dropping a club doc', asked(c)); await answer(c, 'Keep editing'); t('kept', c.$('[name=body]').value === 'Wear the third shirt');
  c.down = lost(); c.$('[data-doc-form] [type=submit]').click(); await settle(60); t('a failed publish keeps the text', c.$('[name=body]').value === 'Wear the third shirt' && c.toasts.at(-1)[1] === 'err'); c.down = null;
  c.$('[data-doc="cancel"]').click(); await settle(20); await answer(c, 'Discard'); t('Discard closes it', !c.$('[data-doc-form]'));
  for (const x of ['More friendlies', 'New anthem']) sqlite.prepare("INSERT INTO suggestions (title, body, by_id, by_name, at, status) VALUES (?, '', '500', 'Player One', ?, 'open')").run(x, Date.now());
  c.$('[data-tab="ideas"]').click(); await settle(80); const forms = c.$$('[data-idea]'), last = forms.at(-1).dataset.idea, first = forms[0].dataset.idea, reply = (id) => c.$(`[data-idea="${id}"] [name=reply]`);
  reply(last).type_('Good idea, we will'); c.$(`[data-idea-rm="${first}"]`).click(); await settle(20);
  t('ideas: tapping Remove once on another idea keeps the half-typed reply', reply(last).value === 'Good idea, we will' && /Sure/.test(c.$(`[data-idea-rm="${first}"]`).textContent));
  reply(last).focus(); reply(last).setSelectionRange(4, 4); c.$(`[data-idea-rm="${first}"]`).dataset.two = 'x'; c.$('[data-if="all"]').click(); t('ideas: the filter keeps it as well, and the cursor stays in that same reply', reply(last).value === 'Good idea, we will' && c.doc.activeElement === reply(last) && reply(last).selectionStart === 4);
  c.$(`[data-idea="${last}"] [type=submit]`).click(); await settle(80); t('ideas: saved on the server, nothing pending', sqlite.prepare('SELECT reply FROM suggestions WHERE id = ?').get(last).reply === 'Good idea, we will' && !c.ctx.PhoenixDialog.dirty());
}
{
  const p = boot('', { token: owner, role: 'owner' }); run(p, 'dialogs.js', 'themestudio.js', 'themeeditor.js'); await settle(80);
  const panel = () => p.$('.tse-panel'), btn = p.$('.tse-btn'); btn.click(); await settle(40); p.$('.tse-x').click(); t('Theme Studio closes without a question when nothing changed', panel().hidden && !asked(p));
  btn.click(); await settle(40); const col = p.$('[data-color]'); col.value = '#123456'; col.dispatchEvent(new (Object.getPrototypeOf(p.fire('x')).constructor)('input')); p.$('.tse-x').click(); await settle(20);
  t('with a colour changed it asks, and stays open', asked(p) && !panel().hidden); await answer(p, 'Keep editing'); t('the colour is still in the draft', p.$('.tse-s').textContent === 'Unsaved changes' && !panel().hidden);
  btn.click(); await settle(20); t('the round button asks too', asked(p)); await answer(p, 'Discard'); t('Discard closes it', panel().hidden && !p.ctx.PhoenixDialog.dirty());
  t('builds and the locker profile use the same guard', /PhoenixDialog\?\.guard\('build'/.test(rd('next/static/builds.js')) && /PhoenixDialog\?\.guard\('profile'/.test(rd('next/static/mylocker.js')) && !/beforeunload/.test(rd('next/static/builds.js') + rd('next/static/mylocker.js')));
}

console.log('\nMy Locker buttons');
{
  const src = rd('next/static/pages.js'), hub = rd('next/pages/hub.mjs'), css = rd('next/static/locker.css'), hidden = /\.lk-landing \.lk-prof,\.lk-landing \.lk-al2\{display:none\}/.test(css);
  const links = [...src.matchAll(/href="([^"$]*)">(📬 Open the inbox|🏅 All badges and achievements|🏅 See what you can unlock|📊 All my stats)/g)].map((m) => [m[2], m[1]]);
  t('the sections are still hidden on the front page, so no button points at them there', hidden && links.length === 4 && !links.some(([, h]) => h.startsWith('#lk-')));
  t('badges and stats open their own pages, on a section that page shows', links.filter(([n]) => /badges|unlock/.test(n)).every(([, h]) => h === 'hub-medals.html#lk-medals') && links.find(([n]) => /stats/.test(n))[1] === 'hub-stats.html#lk-mystats' && /hub-medals\.html/.test(hub) && /\.lk-medals [^{]*#lk-medals|#lk-medals/.test(css + hub));
  t('no promise of more medals “below”', !/more below/.test(src) && /more on the Medals page/.test(src));
  const p = boot('<header class="bar"><div class="wrap"></div></header><a id="inb" href="#bell">Open the inbox</a>', { url: 'https://x.test/hub.html' }); run(p, 'header.js'); await settle(60);
  t('the inbox button opens the bell on the spot', links.find(([n]) => /inbox/.test(n))[1] === '#bell' && !p.$('.hdr-bellp') && (p.loc.hash = '#bell', !p.$('.hdr-bellp').hidden) && !p.nav.length);
}

const seal = (o) => Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 9e4, u: '1', n: 'Boss', ...o })).toString('base64url') + '.sig';
const site = (o = {}, files = ['safe.js', 'session.js']) => { const p = page(o.body || '', { url: o.url || 'https://x.test/index.html', local: o.local || {}, session: o.session || {} }); p.heads = []; Object.assign(p.ctx, { NOREX_API: 'https://api.test', NorexMotion: { toast: (m) => (p.said = m) }, fetch: async (u, x = {}) => { p.heads.push([u, x.headers || {}]); return { ok: true, json: async () => ({ user: { features: [] } }) }; } }); vm.createContext(p.ctx); run(p, ...files); return p; };

console.log('\nGoing back');
{
  const own = seal({ role: 'owner' }), base = () => ({ phoenix_session: own });
  let p = site({ local: base() }); await settle(); p.fire('pageshow', { persisted: true }); t('nothing changed: the page is shown as it was', !p.nav.length);
  p.fire('pageshow', { persisted: false }); t('a normal load is never reloaded', !p.nav.length);
  delete p.local.phoenix_session; p.fire('pageshow', { persisted: true }); t('signed out on another page: Back reloads, so the old role is not shown', p.nav.join() === 'reload');
  p = site({ local: base() }); p.local['phoenix.viewas'] = 'member'; p.local['phoenix.viewas.t'] = String(Date.now()); p.fire('pageshow', { persisted: true }); t('preview role changed: Back reloads', p.nav.join() === 'reload');
  p = site({ local: base() }); await settle(5); p.session['nx.wrote'] = String(Date.now() + 5); p.fire('pageshow', { persisted: true }); t('something was saved on a later page: Back reloads', p.nav.join() === 'reload');
  p = site({ local: base() }); await settle(5); await p.ctx.NorexAuth.call('/api/x', { method: 'POST' }); p.fire('pageshow', { persisted: true }); t('the page’s own save does not reload it', +p.session['nx.wrote'] > 0 && !p.nav.length);
  p = site({ local: base() }); p.ctx.PhoenixDialog = { dirty: () => true }; delete p.local.phoenix_session; p.fire('pageshow', { persisted: true }); t('unsaved text on the page: it is not thrown away, a message says what changed', !p.nav.length && /changed/.test(p.said));
  const look = (v) => JSON.stringify({ scopes: { '*': { tokens: { accent: v } } } }); p = site({ local: { ...base(), 'phoenix.themestudio': look('#111111') } }, ['themestudio.js']); p.local['phoenix.themestudio'] = look('#222222'); p.fire('pageshow', { persisted: true });
  t('a look saved on another page is on this one after Back', p.ctx.PFTheme.config.scopes['*']?.tokens.accent === '#222222');
  await tt('every style, script and picture named in a page carries its version, and the version follows the content', async () => {
    const { stampAssets } = await import('../next/lib/version.mjs'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pfv-')), w = (f, s) => fs.writeFileSync(path.join(dir, f), s);
    const html = '<link rel="stylesheet" href="style.css"><link rel="canonical" href="https://x.test/style.css"><script src="app.js" defer></script><img alt="" src="crest.png"><img src="gone.png"><a href="style.css">x</a>';
    w('style.css', 'a'); w('app.js', 'b'); w('crest.png', 'c'); w('i.html', html); const n = stampAssets(dir), one = fs.readFileSync(path.join(dir, 'i.html'), 'utf8');
    w('i.html', html); w('style.css', 'changed'); stampAssets(dir); const two = fs.readFileSync(path.join(dir, 'i.html'), 'utf8'); fs.rmSync(dir, { recursive: true });
    const v = (s, f) => new RegExp(f.replace('.', '\\.') + '\\?v=([0-9a-f]{8})"').exec(s)?.[1];
    return n === 3 && v(one, 'style.css') !== v(two, 'style.css') && v(one, 'app.js') === v(two, 'app.js') && !!v(one, 'crest.png') && one.includes('src="gone.png"') && one.includes('href="https://x.test/style.css"') && one.includes('<a href="style.css">') && /stampAssets\(out\)/.test(rd('phoenix/build.mjs'));
  });
  await tt('offline, a page still finds a file saved under another version, and old versions are dropped', async () => {
    const { swSource } = await import('../next/lib/swap.mjs'), boxes = {}, on = {}, bare = (u) => u.split('?')[0]; let net = true;
    const box = (n) => (boxes[n] ??= new Map()), find = (m, r, o) => { const k = [...m.keys()].find((x) => (o?.ignoreSearch ? bare(x) === bare(r.url) : x === r.url)); return k && m.get(k); };
    const caches = { open: async (n) => ({ put: async (r, x) => box(n).set(r.url, x), keys: async () => [...box(n).keys()].map((url) => ({ url })), delete: async (k) => box(n).delete(k.url), add: async () => {} }), keys: async () => Object.keys(boxes), match: async (r, o) => { for (const m of Object.values(boxes)) { const x = find(m, r, o); if (x) return x; } } };
    const ctx = { self: { addEventListener: (k, f) => { on[k] = f; }, registration: { scope: 'https://x.test/' } }, caches, location: { origin: 'https://x.test' }, URL, Response: { error: () => 'ERR' }, fetch: async (r) => { if (!net) throw lost(); const x = { ok: true, u: r.url }; x.clone = () => x; return x; }, Promise };
    vm.createContext(ctx); vm.runInContext(swSource(), ctx); const get = async (url) => { let x; on.fetch({ request: { method: 'GET', url, mode: 'no-cors' }, respondWith: (r) => { x = r; } }); const r = await x; await settle(5); return r; };
    await get('https://x.test/style.css?v=1'); await get('https://x.test/style.css?v=2'); await get('https://x.test/crest.png?v=1'); await get('https://x.test/crest.png?v=2'); const kept = Object.values(boxes).flatMap((m) => [...m.keys()]); net = false;
    return kept.join() === 'https://x.test/style.css?v=2,https://x.test/crest.png?v=2' && (await get('https://x.test/style.css?v=3')).u.endsWith('v=2') && (await get('https://x.test/crest.png?v=3')).u.endsWith('v=2') && (await get('https://x.test/none.js')) === 'ERR';
  });
}

console.log('\nView as');
{
  const own = seal({ role: 'owner' }), man = seal({ role: 'manager' }), mem = seal({ role: 'member' }), now = () => String(Date.now());
  const as = (tok, v, at = now(), more = {}) => site({ local: { phoenix_session: tok, ...(v ? { 'phoenix.viewas': v, 'phoenix.viewas.t': at } : {}), ...more }, url: 'https://x.test/staff-controlcenter.html' });
  let p = as(own, '', now(), { 'phoenix.cc.viewas': 'member' }); t('the old Control Center choice that never ended is gone for good', p.ctx.NorexAuth.viewAs === '' && p.ctx.NorexAuth.ccView === '' && !('phoenix.cc.viewas' in p.local));
  const A = (x) => x.ctx.NorexAuth; p = as(own, 'manager'); t('one choice, manager: owner tier pages, Control Center answers as a manager', A(p).viewAs === 'manager' && A(p).as === 'owner' && A(p).ccView === 'manager' && A(p).ccRole === 'manager');
  await A(p).call('/api/y'); t('its requests carry the same role', p.heads.at(-1)[1]['X-View-As'] === 'manager');
  p = as(own, 'member'); t('member and guest: the same one choice drives the Control Center', A(p).as === 'member' && A(p).ccRole === 'member' && A(as(own, 'guest')).as === 'guest' && A(as(own, 'guest')).ccRole === 'member');
  t('a manager can preview down, never as another manager; a member cannot preview at all', A(as(man, 'member')).viewAs === 'member' && A(as(man, 'manager')).viewAs === '' && A(as(mem, 'guest')).viewAs === '' && A(as(mem, 'manager')).ccView === '');
  t('it ends by itself after 3 hours, for every role', ['manager', 'member', 'guest'].every((v) => A(as(own, v, String(Date.now() - 3.1 * 36e5))).viewAs === '' && A(as(own, v, String(Date.now() - 2.9 * 36e5))).viewAs === v));
  p = as(own, 'member'); A(p).setView(''); t('one exit clears it and reloads', !('phoenix.viewas' in p.local) && !('phoenix.viewas.t' in p.local) && p.nav.join() === 'reload');
  p = as(own, ''); A(p).setView('owner'); t('choosing Owner stores nothing', !('phoenix.viewas' in p.local)); A(p).setView('manager'); t('choosing Manager is stamped with the time', p.local['phoenix.viewas'] === 'manager' && +p.local['phoenix.viewas.t'] > 0);
  const bar = (v) => { const q = site({ body: '<header class="bar"><div class="wrap"></div></header>', local: { phoenix_session: own, 'phoenix.viewas': v, 'phoenix.viewas.t': now() } }); q.ctx.PhoenixLinks = { resolve: (l) => l }; run(q, 'header.js'); return q.$('.hdr-va')?.textContent || ''; };
  t('the banner names the role on every page and offers the way back', /as a manager.*Back to owner/.test(bar('manager')) && /as a member.*Back to owner/.test(bar('member')) && /as a guest/.test(bar('guest')));
  t('previewing as owner shows no banner', bar('owner') === '');
  const users = ['header.js', 'dock.js', 'ownerfab.js', 'controlcenter.js', 'ccshell.js'].map((f) => [f, rd('next/static/' + f)]);
  t('every place that changes the view goes through the same setting', users.every(([, s]) => /A\.setView\(/.test(s) && !/'phoenix\.viewas/.test(s) && !/setCcView|cc\.viewas/.test(s)));
  t('Reset view clears it', /VIEW_KEYS = \[[^\]]*'phoenix\.viewas', 'phoenix\.viewas\.t', 'phoenix\.cc\.viewas'/.test(rd('next/static/safe.js')));
}
done();
