// Player Studio bridge: only the owner reaches the owner's computer, only for allowed actions, and nothing is stored online.
import { env, seal } from './mock.mjs';
import worker from '../bot/worker.js';
import { t, done } from './lib.mjs';
import { StudioBridge, READ, WRITE, sha256, pairCode, makeTicket, readTicket } from '../bot/studiobridge.js';
import fs from 'node:fs';

// ---------- a stand-in for the Durable Object's sockets and storage ----------
const store = new Map(), live = [];
const socket = (tag, attachment) => {
  const ws = { tag, attachment, sent: [], closed: false,
    send(d) { this.sent.push(d); this.onsend?.(JSON.parse(d)); }, close() { this.closed = true; const i = live.indexOf(this); if (i >= 0) live.splice(i, 1); },
    serializeAttachment(a) { this.attachment = a; }, deserializeAttachment() { return this.attachment; } };
  live.push(ws);
  return ws;
};
const ctx = { getWebSockets: (tag) => live.filter((w) => w.tag === tag), getTags: (w) => [w.tag], acceptWebSocket() {},
  storage: { get: async (k) => store.get(k), put: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k) } };
const bridge = new StudioBridge(ctx, env);
bridge.accept = (tag, attachment) => ({ server: socket(tag, attachment), response: new Response(null, { status: 200 }) }); // Node has no WebSocketPair
env.STUDIO_BRIDGE = { idFromName: (n) => n, get: () => ({ fetch: (input, init) => bridge.fetch(input instanceof Request ? input : new Request(input, init)) }) };

const owner = await seal({ u: '111', n: 'Boss', a: 'x', adm: true });
const member = await seal({ u: '222', n: 'Mike', a: 'x', adm: false });
const manager = await seal({ u: '444', n: 'Coach', a: 'x', role: 'manager' });
const call = async (path, { token, method = 'GET', body, headers = {} } = {}) => {
  const res = await worker.fetch(new Request(`https://bot${path}`, { method, body, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }), env, { waitUntil() {} });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { s: res.status, d: data, text, h: res.headers };
};

// ---------- who gets in ----------
t('signed out → refused', (await call('/api/studio/status')).s === 403);
t('a member → refused', (await call('/api/studio/status', { token: member })).s === 403);
t('a manager → refused (owner only for now)', (await call('/api/studio/status', { token: manager })).s === 403);
t('a manager cannot read the studio', (await call('/api/studio/r/api/state', { token: manager })).s === 403);
t('"view as" cannot make a member the owner', (await call('/api/studio/status', { token: member, headers: { 'X-View-As': 'owner' } })).s === 403);
t('forged sign-in → refused', (await call('/api/studio/status', { token: owner.slice(0, -2) + 'aa' })).s === 403);
const st = await call('/api/studio/status', { token: owner });
t('the owner sees: not connected, nothing paired', st.s === 200 && st.d.connected === false && st.d.paired === false);
t('answers carry the site-only CORS header', st.h.get('Access-Control-Allow-Origin') === new URL(env.SITE_URL).origin);
const offline = await call('/api/studio/r/api/state', { token: owner });
t('computer off → says so (503), nothing queued', offline.s === 503 && offline.d.offline === true && store.size === 0);

// ---------- the picture ticket ----------
const { d: tk } = await call('/api/studio/ticket', { token: owner });
t('only the owner gets a ticket', (await call('/api/studio/ticket', { token: member })).s === 403 && !!tk.ticket);
t('a ticket reads', (await call(`/api/studio/r/api/state?k=${tk.ticket}`)).s === 503);
t('a ticket can never change anything', (await call(`/api/studio/r/api/approve?k=${tk.ticket}`, { method: 'POST', body: '{}' })).s === 403);
t('a ticket is not a sign-in', (await call('/api/studio/status', { token: tk.ticket })).s === 403 && (await call('/api/me', { token: tk.ticket })).s === 401);
t('a sign-in is not a ticket', (await call(`/api/studio/r/api/state?k=${owner}`)).s === 403);
t('an expired ticket fails', (await readTicket(env, await makeTicket(env, '111', Date.now() - 3700e3))) === null);
t('an altered ticket fails', (await readTicket(env, tk.ticket.replace(/^111/, '222'))) === null);

// ---------- only listed actions travel ----------
for (const path of ['/api/bridge-on', '/api/bridge-off', '/api/mcp-add', '/api/mcp-connect', '/api/mcp-disconnect', '/api/mcp-remove', '/api/mcp-update', '/api/mcp-test']) {
  t(`${path} stays on the computer`, !WRITE.includes(path) && (await call(`/api/studio/r${path}`, { token: owner, method: 'POST', body: '{}' })).s === 403);
}
t('reads are limited to the list too', (await call('/api/studio/r/oauth/callback', { token: owner })).s === 403 && !READ.includes('/api/events'));
t('traversal cannot leave the list', (await call('/api/studio/r/api/state/../mcp-test', { token: owner })).s === 403);

// ---------- pairing ----------
const KEY = 'k'.repeat(48);
t('a short key is refused', (await bridge.fetch(new Request('https://studio/helper', { headers: { Upgrade: 'websocket', 'X-Studio-Key': 'short' } }))).status === 401);
await bridge.fetch(new Request('https://studio/helper', { headers: { Upgrade: 'websocket', 'X-Studio-Key': KEY } }));
const pending = live.find((w) => w.tag === 'pending');
t('an unapproved computer is only asked for its code', pending && JSON.parse(pending.sent[0]).t === 'code' && !pending.sent[0].includes(KEY));
await bridge.webSocketMessage(pending, JSON.stringify({ t: 'changed' }));
t('an unapproved computer is not listened to', (await call('/api/studio/status', { token: owner })).d.connected === false);
t('a wrong code pairs nothing', (await call('/api/studio/pair', { token: owner, method: 'POST', body: JSON.stringify({ code: '00000000' }) })).s === 404 && !store.has('paired'));
const code = await pairCode(await sha256(KEY));
t('a member cannot approve a computer', (await call('/api/studio/pair', { token: member, method: 'POST', body: JSON.stringify({ code }) })).s === 403 && !store.has('paired'));
t('the owner approves it with the code', (await call('/api/studio/pair', { token: owner, method: 'POST', body: JSON.stringify({ code: code.toLowerCase() }) })).s === 200);
t('only the key’s fingerprint is kept', store.get('paired') === (await sha256(KEY)) && ![...store.values()].includes(KEY));
const py = fs.readFileSync(new URL('../phoenix/studio/README.md', import.meta.url), 'utf8');
t('the computer’s code rule is documented', py.includes('first 8'));

// ---------- relaying ----------
await bridge.fetch(new Request('https://studio/helper', { headers: { Upgrade: 'websocket', 'X-Studio-Key': KEY } }));
const helper = live.find((w) => w.tag === 'helper');
t('the approved computer is ready', helper && JSON.parse(helper.sent[0]).t === 'ready');
const view = socket('view');
const seen = [];
let got = { head: null, body: [] };
const answer = (id, status, ctype, text, disposition) => {
  const data = Buffer.from(text).toString('base64'), pieces = [data.slice(0, 7), data.slice(7)];
  bridge.webSocketMessage(helper, JSON.stringify({ t: 'res', id, status, ctype, disposition, parts: 2 }));
  pieces.forEach((p, i) => bridge.webSocketMessage(helper, JSON.stringify({ t: 'part', id, i, data: p })));
};
let reply = { status: 200, ctype: 'application/json', text: '{"ok":true}' };
helper.onsend = (m) => {
  if (m.t === 'req') { got = { head: m, body: [] }; seen.push(m); }
  if (m.t === 'part') got.body[m.i] = m.data;
  const complete = m.t === 'req' ? m.parts === 0 : got.body.filter(Boolean).length === got.head.parts;
  if (complete) queueMicrotask(() => answer(got.head.id, reply.status, reply.ctype, reply.text, reply.disposition));
};
const state = await call('/api/studio/r/api/state', { token: owner });
t('a read comes back from the computer', state.s === 200 && state.d.ok === true && seen.at(-1).path === '/api/state');
const photo = `data:image/jpeg;base64,${'A'.repeat(450000)}`;
const made = await call('/api/studio/r/api/create', { token: owner, method: 'POST', body: JSON.stringify({ front: photo }) });
t('a large upload travels in pieces and arrives whole', made.s === 200 && got.head.parts === 3 && JSON.parse(got.body.join('')).front === photo);
t('uploads are not kept online', store.size === 1);
await call(`/api/studio/r/api/file?id=r1&name=a.png&k=${tk.ticket}`);
t('the ticket is not passed to the computer', seen.at(-1).path === '/api/file?id=r1&name=a.png');
reply = { status: 200, ctype: 'text/html', text: '<script>alert(1)</script>', disposition: 'attachment; filename="x"\r\nSet-Cookie: a=b' };
const odd = await call('/api/studio/r/api/state', { token: owner });
t('the computer cannot serve a web page from the server’s address', odd.h.get('Content-Type') === 'application/octet-stream' && odd.h.get('X-Content-Type-Options') === 'nosniff' && /sandbox/.test(odd.h.get('Content-Security-Policy')) && !odd.h.get('Content-Disposition'));
await bridge.webSocketMessage(helper, JSON.stringify({ t: 'changed' }));
t('a change on the computer is announced to the page at once', view.sent.some((d) => JSON.parse(d).type === 'changed'));
const before = view.sent.length;
await bridge.webSocketMessage(view, JSON.stringify({ t: 'changed' }));
t('a page cannot speak for the computer', view.sent.length === before);
helper.onsend = null; bridge.timeout = 20;
t('no answer → 504, not a hang', (await call('/api/studio/r/api/state', { token: owner })).s === 504);
bridge.timeout = 60000;
const hanging = call('/api/studio/r/api/state', { token: owner });
await new Promise((r) => setTimeout(r, 20));
await bridge.webSocketClose(helper, 1006);
t('computer drops mid-request → told at once', (await hanging).s === 503);
t('the page is told it disconnected', JSON.parse(view.sent.at(-1)).connected === false);
t('unpairing forgets the computer', (await call('/api/studio/unpair', { token: owner, method: 'POST', body: '{}' })).s === 200 && !store.has('paired'));

// ---------- a crash on the server still tells the page why ----------
const working = env.STUDIO_BRIDGE;
env.STUDIO_BRIDGE = { idFromName: (n) => n, get: () => ({ fetch: async () => { throw new Error('the object broke'); } }) };
const broken = await call('/api/studio/r/api/create', { token: owner, method: 'POST', body: '{}' }).catch((e) => ({ s: 0, d: null, h: new Headers(), thrown: e.message }));
t('a crash comes back with the reason and the CORS header, not a bare failure', broken.s === 500 && broken.d?.error === 'the object broke' && broken.h.get('Access-Control-Allow-Origin') === new URL(env.SITE_URL).origin);
env.STUDIO_BRIDGE = working;

// ---------- the published page and server config ----------
const toml = fs.readFileSync(new URL('../bot/wrangler.toml', import.meta.url), 'utf8');
t('wrangler declares the object and its migration', /name = "STUDIO_BRIDGE"/.test(toml) && /new_sqlite_classes = \["StudioBridge"\]/.test(toml));
const page = fs.readFileSync(new URL('../phoenix/studio/player-studio.html', import.meta.url), 'utf8');
t('the page is hidden from search engines and takes its server from config', /noindex/.test(page) && page.includes("'__PHOENIX_API__'") && !/workers\.dev/.test(page));
t('the shared page code reaches the computer only through its host', !/new EventSource\(`|fetch\('\/api/.test(fs.readFileSync(new URL('../phoenix/studio/player-studio.js', import.meta.url), 'utf8')));
done();
