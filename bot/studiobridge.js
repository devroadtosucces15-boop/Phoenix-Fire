// Player Studio bridge (owner only). The studio runs on the owner's computer, which opens ONE WebSocket out to this
// Durable Object and keeps it open. The owner's page talks to the same object: each click is passed down that line at once,
// and every change on the computer is announced back. Nothing here stores photos or results; they only pass through.
//
//   /api/studio/helper (WS)  the computer, identified by the key it made for itself (header X-Studio-Key)
//   /api/studio/pair         owner types the code the computer shows → that computer is approved
//   /api/studio/ws?t=        the owner's page: "something changed" and connected / not connected
//   /api/studio/r/<path>     one request passed to the computer. Writes need the owner's session; pictures may use a
//                            one-hour, read-only ticket because <img> cannot send a header.
// Plain class (not `extends DurableObject`) so Node tests can import the Worker without `cloudflare:workers`.

export const READ = ['/api/state', '/api/file', '/api/ref', '/asset/font', '/asset/crest', '/asset/card', '/asset/kit', '/asset/preset'];
export const WRITE = ['create', 'order', 'run', 'upload', 'build', 'fit', 'approve', 'reopen', 'setup'].map((a) => `/api/${a}`);
const CHUNK = 200000;
const MAX_BODY = 45_000_000; // two full-body photos as data URLs fit comfortably
const MAX_REPLY = 62_000_000; // base64 characters
const PAIR_WINDOW = 15 * 60 * 1000;
const SAFE_TYPES = ['application/json', 'image/png', 'image/jpeg', 'font/ttf'];
const OFFLINE = 'Your computer is not connected. Start Player Studio on it, then try again.';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
// The code both sides can work out from the key's fingerprint; showing it reveals nothing usable.
export const pairCode = async (fingerprint) => (await sha256(fingerprint)).slice(0, 8).toUpperCase();
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

export class StudioBridge {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    this.waiting = new Map(); // request id → { resolve, head, parts, got, size }
    this.timeout = 60000;
    if (globalThis.WebSocketRequestResponsePair) ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  sockets(tag) { return this.ctx.getWebSockets(tag); }

  async status(except) {
    const connected = this.sockets('helper').some((ws) => ws !== except);
    return { connected, paired: !!(await this.ctx.storage.get('paired')) };
  }

  async tell(message) {
    const data = JSON.stringify(message);
    for (const ws of this.sockets('view')) { try { ws.send(data); } catch { /* closing */ } }
  }

  drop(ws, why) { try { ws.close(1000, why); } catch { /* already closed */ } }

  accept(tag, attachment) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [tag]);
    if (attachment) server.serializeAttachment(attachment);
    return { server, response: new Response(null, { status: 101, webSocket: client }) };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const upgrade = request.headers.get('Upgrade') === 'websocket';
    if (url.pathname === '/helper' && upgrade) {
      const key = request.headers.get('X-Studio-Key') || '';
      if (key.length < 32 || key.length > 200) return new Response('Bad key', { status: 401 });
      const fingerprint = await sha256(key);
      if ((await this.ctx.storage.get('paired')) === fingerprint) {
        for (const old of this.sockets('helper')) this.drop(old, 'replaced');
        const { server, response } = this.accept('helper');
        server.send(JSON.stringify({ t: 'ready' }));
        await this.tell({ type: 'status', connected: true, paired: true });
        return response;
      }
      const waiting = this.sockets('pending');
      if (waiting.length >= 3) this.drop(waiting[0], 'too many computers waiting');
      const { server, response } = this.accept('pending', { fingerprint, code: await pairCode(fingerprint), at: Date.now() });
      server.send(JSON.stringify({ t: 'code' }));
      return response;
    }
    if (url.pathname === '/view' && upgrade) {
      const { server, response } = this.accept('view');
      server.send(JSON.stringify({ type: 'status', ...(await this.status()) }));
      return response;
    }
    if (url.pathname === '/status') return reply(await this.status());
    if (url.pathname === '/pair' && request.method === 'POST') {
      const code = String((await request.json().catch(() => ({}))).code || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
      const found = this.sockets('pending').filter((ws) => {
        const a = ws.deserializeAttachment();
        return a && a.code === code && Date.now() - a.at < PAIR_WINDOW;
      });
      if (found.length !== 1) return reply({ error: 'No computer is waiting with that code. Press “Connect to website” on your computer and type the code it shows.' }, 404);
      await this.ctx.storage.put('paired', found[0].deserializeAttachment().fingerprint);
      for (const old of this.sockets('helper')) this.drop(old, 'replaced');
      found[0].send(JSON.stringify({ t: 'paired' }));
      this.drop(found[0], 'paired');
      return reply({ ok: true });
    }
    if (url.pathname === '/unpair' && request.method === 'POST') {
      await this.ctx.storage.delete('paired');
      for (const ws of [...this.sockets('helper'), ...this.sockets('pending')]) this.drop(ws, 'unpaired');
      this.failAll();
      await this.tell({ type: 'status', connected: false, paired: false });
      return reply({ ok: true });
    }
    if (url.pathname === '/rpc' && request.method === 'POST') return this.rpc(await request.json());
    return new Response('Not found', { status: 404 });
  }

  // Send one request down the open line and wait for its answer.
  async rpc({ method, path, body }) {
    const helper = this.sockets('helper').at(-1);
    if (!helper) return reply({ error: OFFLINE, offline: true }, 503);
    if (this.waiting.size >= 60) return reply({ error: 'Too many requests at once. Try again in a moment.' }, 429);
    const id = crypto.randomUUID();
    const text = body || '';
    const parts = Math.ceil(text.length / CHUNK);
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, reply({ error: 'Your computer did not answer in time.' }, 504)), this.timeout);
      this.waiting.set(id, { resolve, timer, head: null, got: [], count: 0, size: 0 });
    });
    try {
      helper.send(JSON.stringify({ t: 'req', id, method, path, parts }));
      for (let i = 0; i < parts; i++) helper.send(JSON.stringify({ t: 'part', id, i, data: text.slice(i * CHUNK, (i + 1) * CHUNK) }));
    } catch { this.settle(id, reply({ error: OFFLINE, offline: true }, 503)); }
    return answer;
  }

  settle(id, response) {
    const job = this.waiting.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    this.waiting.delete(id);
    job.resolve(response);
  }

  failAll() { for (const id of [...this.waiting.keys()]) this.settle(id, reply({ error: OFFLINE, offline: true }, 503)); }

  finish(id) {
    const job = this.waiting.get(id);
    const bytes = Uint8Array.from(atob(job.got.join('')), (c) => c.charCodeAt(0));
    const type = String(job.head.ctype || '').split(';')[0];
    const headers = { 'Content-Type': SAFE_TYPES.includes(type) ? type : 'application/octet-stream' };
    if (/^attachment; filename="[\w .-]{1,120}"$/.test(job.head.disposition || '')) headers['Content-Disposition'] = job.head.disposition;
    const status = Number(job.head.status);
    this.settle(id, new Response(bytes, { status: status >= 200 && status < 600 ? status : 502, headers }));
  }

  async webSocketMessage(ws, message) {
    // Only the approved computer is listened to. Pages and unapproved computers cannot say anything.
    if (!this.ctx.getTags(ws).includes('helper')) return;
    let m;
    try { m = JSON.parse(message); } catch { return; }
    if (m.t === 'changed') return this.tell({ type: 'changed' });
    const job = this.waiting.get(m.id);
    if (!job) return;
    if (m.t === 'res') {
      job.head = m;
      if (!m.parts) this.finish(m.id);
    } else if (m.t === 'part' && job.head && Number.isInteger(m.i) && m.i >= 0 && m.i < job.head.parts && job.got[m.i] === undefined) {
      job.got[m.i] = String(m.data);
      job.size += job.got[m.i].length;
      job.count += 1;
      if (job.size > MAX_REPLY) this.settle(m.id, reply({ error: 'That answer was too large.' }, 502));
      else if (job.count === job.head.parts) this.finish(m.id);
    }
  }

  async gone(ws) {
    if (!this.ctx.getTags(ws).includes('helper')) return;
    if (!this.sockets('helper').some((other) => other !== ws)) {
      this.failAll();
      await this.tell({ type: 'status', ...(await this.status(ws)) });
    }
  }

  async webSocketClose(ws, code) { await this.gone(ws); this.drop(ws, code === 1005 ? 'bye' : 'closed'); }
  async webSocketError(ws) { await this.gone(ws); try { ws.close(1011, 'error'); } catch { /* already closed */ } }
}

// ---------- the public routes (called by bot/members.js) ----------
const TICKET_SECONDS = 3600;
async function sign(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`${env.DISCORD_CLIENT_SECRET}:studio-view`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
// Its own signing label, so a ticket can never be used as a sign-in and a sign-in never as a ticket.
export async function makeTicket(env, userId, now = Date.now()) {
  const body = `${userId}.${Math.floor(now / 1000) + TICKET_SECONDS}`;
  return `${body}.${await sign(env, body)}`;
}
export async function readTicket(env, ticket, now = Date.now()) {
  const [userId, exp, mac] = String(ticket || '').split('.');
  if (!mac || !(Number(exp) > now / 1000) || (await sign(env, `${userId}.${exp}`)) !== mac) return null;
  return { u: userId, exp: Number(exp) };
}

// `isOwner(userId, session)` is supplied by members.js and uses the club's real role rules (never "view as").
export async function studioRoute(request, env, url, session, { isOwner, cors }) {
  const fail = (msg, status) => cors(env, reply({ error: msg }, status));
  if (!env.STUDIO_BRIDGE) return fail('The Player Studio connection is not set up on this server.', 503);
  const stub = env.STUDIO_BRIDGE.get(env.STUDIO_BRIDGE.idFromName('owner'));
  const path = url.pathname.slice('/api/studio'.length);
  const upgrade = request.headers.get('Upgrade') === 'websocket';
  if (path === '/helper') { // the computer: it proves itself to the object with its own key, not with a member sign-in
    if (!upgrade) return fail('Not found', 404);
    return stub.fetch(new Request('https://studio/helper', request));
  }
  const bearer = session && (await isOwner(session.u, session)) ? session : null;
  const ticketText = url.searchParams.get(path === '/ws' ? 't' : 'k');
  const ticket = !bearer && ticketText ? await readTicket(env, ticketText) : null;
  const viewer = bearer || ticket; // a ticket is only ever issued to a signed-in owner, is signed, and lasts an hour

  if (path === '/ws') {
    if (!viewer || !upgrade) return new Response('Owner only', { status: 403 });
    return stub.fetch(new Request('https://studio/view', request));
  }
  if (path.startsWith('/r/')) {
    const target = path.slice(2);
    if (request.method === 'GET') {
      if (!viewer) return fail('Owner only.', 403);
      if (!READ.includes(target)) return fail('That is only available on the computer running the studio.', 403);
    } else if (request.method === 'POST') {
      if (!bearer) return fail('Owner only.', 403); // a picture ticket can never change anything
      if (!WRITE.includes(target)) return fail('That is only available on the computer running the studio.', 403);
    } else return fail('Method not allowed.', 405);
    if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return fail('Those pictures are too large. Use smaller files.', 413);
    const body = request.method === 'POST' ? await request.text() : '';
    if (body.length > MAX_BODY) return fail('Those pictures are too large. Use smaller files.', 413);
    const query = new URLSearchParams(url.search);
    query.delete('k');
    const full = target + (query.size ? `?${query}` : '');
    const out = await stub.fetch(new Request('https://studio/rpc', { method: 'POST', body: JSON.stringify({ method: request.method, path: full, body }) }));
    const res = cors(env, out);
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    return res;
  }
  if (!bearer) return fail('Owner only.', 403);
  if (path === '/status' && request.method === 'GET') return cors(env, await stub.fetch('https://studio/status'));
  if (path === '/ticket' && request.method === 'GET') return cors(env, reply({ ticket: await makeTicket(env, bearer.u), seconds: TICKET_SECONDS }));
  if ((path === '/pair' || path === '/unpair') && request.method === 'POST') {
    return cors(env, await stub.fetch(new Request(`https://studio${path}`, { method: 'POST', body: await request.text() })));
  }
  return fail('Not found', 404);
}
