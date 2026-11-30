/* Player Studio on the website (owner only). It signs in with the site's Discord sign-in, reaches the owner's computer
   through the Worker (bot/studiobridge.js), and then starts the same page the computer shows (player-studio.js).
   Nothing here looks for changes on a timer: the computer says when something changed. */
(() => {
  const API = window.PHOENIX_API, KEY = 'phoenix_session', OLD = 'norex_session';
  const $ = (s) => document.querySelector(s);
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private window */ } }, drop(k) { try { localStorage.removeItem(k); } catch { /* private window */ } } };

  const back = new URLSearchParams(location.hash.slice(1));
  const returned = back.get(KEY) || back.get(OLD);
  if (returned) { store.set(KEY, returned); store.set(OLD, returned); history.replaceState(null, '', location.pathname + location.search); }

  const readSession = (token) => {
    try {
      const data = JSON.parse(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
      return data.exp > Date.now() / 1000 ? data : null;
    } catch { return null; }
  };
  let token = returned || store.get(KEY) || store.get(OLD);
  if (token && !readSession(token)) token = null;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  let ticket = '', started = false, line = null, wait = 1000, listeners = null, last = { connected: false, paired: false };

  const bar = (state, text) => { $('#dot').className = `dot ${state}`; $('#link').textContent = text; };
  const signIn = () => { location.href = `${API}/auth/login?return=${encodeURIComponent(location.href.split('#')[0])}`; };
  const gate = (html) => { $('#gate').innerHTML = html; $('#gate').hidden = !html; };

  function askSignIn(title, text, button) {
    bar('off', 'Signed out');
    $('#app').hidden = true;
    gate(`<div class="box"><h2>${title}</h2><p>${text}</p><button class="go" id="signin">${button}</button></div>`);
    $('#signin').onclick = signIn;
  }

  async function call(path, options = {}) {
    let res;
    try { res = await fetch(`${API}/api/studio${path}`, { ...options, headers: { ...auth(), ...(options.body ? { 'Content-Type': 'application/json' } : {}) } }); }
    catch { throw Object.assign(new Error('Could not reach the website’s server. Check your connection.'), { status: 0 }); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `The server answered ${res.status}.`), { status: res.status });
    return data;
  }

  function pairingForm(replacing) {
    return `<div class="box"><h2>${replacing ? 'Connecting a different computer?' : 'Connect your computer'}</h2>
      <ol><li>On the computer that runs Player Studio, open its page and go to <b>Accounts and order</b>.</li>
      <li>Press <b>Connect to website</b>.</li><li>Type the code it shows here.</li></ol>
      <form id="pair" class="row"><label>Code from your computer<input id="code" required maxlength="9" autocomplete="off" spellcheck="false"></label><button class="go">Approve this computer</button></form>
      <p class="err" id="pairError" role="alert"></p></div>`;
  }

  function showWaiting() {
    const offline = last.paired
      ? '<div class="box"><h2>Your computer is not connected</h2><p>Switch it on and start Player Studio. This page carries on by itself as soon as it connects. Requests can’t be saved while it is off, because your photos stay on that computer.</p></div>'
      : '';
    // keep a half-typed code if only the status changed
    const typed = $('#code')?.value || '';
    gate(offline + pairingForm(last.paired));
    $('#code').value = typed;
    $('#pair').onsubmit = async (event) => {
      event.preventDefault();
      $('#pairError').textContent = '';
      try { await call('/pair', { method: 'POST', body: JSON.stringify({ code: $('#code').value }) }); bar('', 'Approved. Waiting for the computer to connect'); }
      catch (e) { $('#pairError').textContent = e.message; }
    };
  }

  function say(text) { const el = $('#msg'); if (el) el.textContent = text; }

  function status(next) {
    const wasConnected = last.connected;
    last = next;
    $('#unpair').hidden = !next.paired;
    if (next.connected) {
      bar('on', 'Your computer is connected');
      gate('');
      if (!started) return start();
      $('#app').hidden = false;
      if (!wasConnected) { say(''); listeners?.changed(); }
    } else {
      bar('off', next.paired ? 'Your computer is not connected' : 'No computer connected yet');
      if (!started) showWaiting(); // once the studio is on screen it stays there, so nothing typed or shown is lost
      else if (!next.paired) { $('#app').hidden = true; showWaiting(); }
      else say('Your computer is not connected. Steps already running there carry on; this page catches up when it reconnects.');
    }
  }

  const script = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error(`Could not load ${src}`)); document.body.append(s); });

  async function start() {
    started = true;
    window.StudioHost = {
      remote: true,
      url: (path) => `${API}/api/studio/r${path}${path.includes('?') ? '&' : '?'}k=${encodeURIComponent(ticket)}`,
      headers: auth,
      postHeaders: auth,
      listen(changed) { listeners = { changed }; },
    };
    try {
      const font = new FontFace('PhoenixOswald', `url("${window.StudioHost.url('/asset/font')}")`, { weight: '700' });
      document.fonts.add(await font.load());
    } catch { /* the card falls back to a system font; the studio still works */ }
    try {
      $('#app').hidden = false;
      await script('player-studio-card.js');
      await script('player-studio.js');
    } catch (e) { started = false; $('#app').hidden = true; gate(`<div class="box"><p class="err">${e.message}. Reload the page.</p></div>`); }
  }

  /* A ticket lets pictures and downloads load. It is read-only and lasts an hour, so it is renewed shortly before then. */
  let renewal = null;
  async function renewTicket() {
    const data = await call('/ticket');
    const old = ticket;
    ticket = data.ticket;
    if (old) {
      for (const a of document.querySelectorAll('a[href*="/api/studio/r/"]')) a.href = a.href.replace(`k=${encodeURIComponent(old)}`, `k=${encodeURIComponent(ticket)}`);
    }
    clearTimeout(renewal);
    renewal = setTimeout(() => renewTicket().catch(() => say('Your sign-in needs refreshing. Reload the page.')), Math.max(60, data.seconds - 300) * 1000);
  }

  /* One open line to the server. It is quiet until the computer connects, disconnects or reports a change. */
  let keepAlive = null;
  function openLine() {
    line = new WebSocket(`${API.replace(/^http/, 'ws')}/api/studio/ws?t=${encodeURIComponent(ticket)}`);
    line.onopen = () => {
      wait = 1000;
      clearInterval(keepAlive);
      keepAlive = setInterval(() => { if (line.readyState === 1) line.send('ping'); }, 50000); // stops the idle line being closed; asks for nothing
    };
    line.onmessage = (event) => {
      if (event.data === 'pong') return;
      let m;
      try { m = JSON.parse(event.data); } catch { return; }
      if (m.type === 'status') status({ connected: !!m.connected, paired: !!m.paired });
      else if (m.type === 'changed') listeners?.changed();
    };
    line.onclose = () => {
      clearInterval(keepAlive);
      bar('off', 'Lost the live connection. Reconnecting');
      last = { ...last, connected: false };
      setTimeout(async () => {
        try { await renewTicket(); openLine(); }
        catch (e) {
          if (e.status === 401 || e.status === 403) return askSignIn('Sign in again', 'Your sign-in has ended.', 'Sign in with Discord');
          wait = Math.min(60000, wait * 2);
          line.onclose();
        }
      }, wait);
    };
  }

  $('#unpair').onclick = async () => {
    if (!confirm('Disconnect this computer from the website? Your requests stay on the computer.')) return;
    try { await call('/unpair', { method: 'POST', body: '{}' }); } catch (e) { say(e.message); }
  };

  async function boot() {
    if (!token) return askSignIn('Owner sign-in', 'Player Studio is only open to the club owner.', 'Sign in with Discord');
    try {
      await call('/status');
      await renewTicket();
      openLine(); // the first message on the line says whether the computer is connected
    } catch (e) {
      if (e.status === 403) return askSignIn('Owner only', 'You are signed in, but this account is not the owner. If you have another Discord account that is, sign in with it.', 'Sign in again');
      if (e.status === 401) return askSignIn('Sign in again', 'Your sign-in has ended.', 'Sign in with Discord');
      bar('off', 'Not available');
      gate(`<div class="box"><p class="err">${e.message}</p><button id="retry">Try again</button></div>`);
      $('#retry').onclick = boot;
    }
  }
  boot();
})();
