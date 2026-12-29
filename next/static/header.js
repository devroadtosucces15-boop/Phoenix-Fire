// Header tools (feedback #56): 🔍 search palette (/ or Ctrl+K), Discord avatar chip with the live online count and its dropdown,
// "Preview as" for the owner (#53). Reuses the Worker routes of the old site: GET/POST /api/presence (flag presence), GET /api/hub (flag hub).
// The dropdown and the palette are mounted on <body> (the header's backdrop-filter would trap position:fixed inside it).
(() => {
  const d = document, A = window.NorexAuth, N = window.NOREX || {}, API = window.NOREX_API;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]);
  const wrap = () => d.querySelector('.bar .wrap');
  const slug = (s) => encodeURIComponent(String(s));
  let box = null, pal = null, panel = null, pill = null, live = null, bell = null, chat = null, state = { online: 0, people: [], recent: [], ok: false }, timer = 0;

  // ---------- search palette ----------
  const SETTINGS = [
    ['Motion & effects', 'Settings · animations, glow, tilt, haptics', '🎬', { act: 'motion' }, 'motion effects animation calm full glow tilt parallax haptics settings'],
    ['Alert settings', 'Settings · choose how each alert reaches you', '⚙️', { href: 'hub-alerts.html' }, 'alert notification settings discord dm push site off'],
    ['Alerts inbox', 'Bell · everything the club sent you', '🔔', { act: 'bell' }, 'alerts inbox notifications bell unread'],
    ['Clubhouse feed', 'Clubhouse · goals, results and posts', '📰', { href: 'hub-clubhouse.html#ch-feed' }, 'feed club news posts'],
    ['Direct messages & chat', 'Clubhouse · chat room and DMs', '💬', { href: 'hub-clubhouse.html#ch-chat' }, 'chat messages dm direct inbox'],
    ['Card Studio', 'My Locker · send a photo for your player card', '🎨', { href: 'hub-cardstudio.html#lk-cards' }, 'card studio artwork portrait photo face avatar player card'],
    ['Ideas & suggestions', 'Clubhouse · suggest something', '💡', { href: 'hub-clubhouse.html#ch-ideas' }, 'ideas suggestions feedback']];
  // PF-042: real actions (run in place, never navigate) + recents (last 5 picks, this browser only)
  const ACTIONS = [
    ['Copy link to this page', 'Action · copy the address', '🔗', 'copy', 'copy link share url address page'],
    ['Back to top', 'Action · scroll to the top of the page', '⬆️', 'top', 'top scroll up start'],
    ['Motion & effects', 'Action · animations, glow, tilt, haptics', '🎬', 'motion', 'motion effects animation calm full glow tilt parallax haptics settings'],
    ['Alerts inbox', 'Action · everything the club sent you', '🔔', 'bell', 'alerts inbox notifications bell unread']];
  const RKEY = 'phoenix.search.recent';
  const recents = () => { try { const r = JSON.parse(localStorage.getItem(RKEY) || '[]'); return Array.isArray(r) ? r.filter((x) => x && x.label && (x.act || x.href)).slice(0, 5) : []; } catch { return []; } };
  const remember = (r) => { try { const k = (x) => x.act || x.href; const rec = { sec: 'Recent', label: r.label, sub: r.sub, emo: r.emo, href: r.href, act: r.act }; localStorage.setItem(RKEY, JSON.stringify([rec, ...recents().filter((x) => k(x) !== k(rec))].slice(0, 5))); } catch {} };
  const forgetRecents = () => { try { localStorage.removeItem(RKEY); } catch {} };
  const items = () => {
    // Treat the embedded site index as untrusted input: one incomplete player/nav record must
    // never break the whole header (or the page behind the search dialog).
    const groups = Array.isArray(N.nav) ? N.nav : [];
    const roster = Array.isArray(N.players) ? N.players : [];
    const seen = new Set();
    const menus = groups.filter((g) => g && g.l && g.href).map((g) => ({
      sec: 'Menus', label: String(g.l), sub: 'Menu · ' + (Array.isArray(g.subs) ? g.subs.slice(0, 3).map((x) => x?.[1]).filter(Boolean).join(', ') : ''),
      href: String(g.href), emo: '🧭', score: 1
    }));
    const pages = groups.flatMap((g) => (Array.isArray(g?.subs) ? g.subs : []).filter((x) => Array.isArray(x) && x[0] && x[1]).map(([h, l, ds]) => ({
      sec: 'Pages', label: String(l), sub: `${g.l || 'Section'} · ${ds || ''}`, href: String(h), emo: '📄', score: 1
    }))).filter((i) => !seen.has(i.href) && seen.add(i.href));
    const people = roster.filter((p) => p && p.n && p.k).map((p) => ({
      sec: 'Players', label: String(p.n), sub: `${p.line || ''} · ${p.ovr ? 'OVR ' + p.ovr : 'unrated'}`,
      href: `player-${slug(p.k)}.html`, emo: '👤', score: 2
    }));
    const acts = ACTIONS.filter((x) => A?.session || x[3] !== 'bell').map(([label, sub, emo, act, kw]) => ({ sec: 'Actions', label, sub, emo, href: '#', act, kw, score: 1 }));
    const sets = SETTINGS.filter((x) => !x[3].act).filter((x) => A?.session || !/alert|chat|feed|messages|ideas|card studio/i.test(x[0] + x[1])).map(([label, sub, emo, t, kw]) => ({
      sec: 'Settings', label, sub, emo, href: t.href || '#', act: t.act, kw, score: 1
    }));
    // Each top-level menu keeps its own landing page; child pages keep their own hrefs.
    return [...people, ...pages, ...menus, ...acts, ...sets].filter((i) => i.href === '#' ? !!i.act : true);
  };
  const ORDER = ['Recent', 'Actions', 'Players', 'Pages', 'Menus', 'Settings'];
  let sel = 0, results = [];
  const drawPal = () => {
    if (!pal) return;
    const input = pal.querySelector('input'), listEl = pal.querySelector('ul');
    if (!input || !listEl) return;
    const q = input.value.trim().toLowerCase();
    const hit = (i) => (i.label + ' ' + i.sub + ' ' + (i.kw || '')).toLowerCase().includes(q);
    const all = items();
    const list = q ? all.filter(hit).sort((a, b) => (Number(b.label.toLowerCase().startsWith(q)) - Number(a.label.toLowerCase().startsWith(q))) || b.score - a.score).slice(0, 40) : [...recents(), ...all.filter((i) => i.sec === 'Actions').slice(0, 3), ...all.filter((i) => i.sec === 'Pages').slice(0, 5), ...all.filter((i) => i.sec === 'Settings').slice(0, 2)];
    results = ORDER.flatMap((sec) => list.filter((i) => i.sec === sec).slice(0, q ? 8 : 9));
    sel = 0;
    let n = 0, last = '';
    listEl.innerHTML = results.map((r) => { const h = r.sec !== last ? `<li class="phd" aria-hidden="true">${esc(r.sec)}${r.sec === 'Recent' ? '<button type="button" class="pclr" aria-label="Clear recent searches">Clear</button>' : ''}</li>` : ''; last = r.sec; return `${h}<li><a href="${esc(r.href)}"${r.act ? ` data-act="${r.act}"` : ''} class="${n++ ? '' : 'sel'}"><span class="pe" aria-hidden="true">${r.emo}</span><span><b>${esc(r.label)}</b><small>${esc(r.sub)}</small></span><kbd class="pk" aria-hidden="true">↵</kbd></a></li>`; }).join('') || '<li class="pnone">No matches – try a player, page or setting.</li>';
  };
  const go = (r) => {
    if (!r) return;
    remember(r);
    if (r.act === 'copy') { closePal(); try { navigator.clipboard.writeText(location.href).then(() => window.PhoenixNotices?.show?.('Link copied')); } catch {} return; }
    if (r.act === 'top') { closePal(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (r.act === 'motion') { closePal(); window.NorexMotion?.settings?.(); return; }
    if (r.act === 'bell') { closePal(); window.PhoenixBell?.open(); return; }
    if (typeof r.href === 'string' && r.href && r.href !== '#') location.assign(r.href);
  };
  const openPal = () => {
    if (!pal) {
      pal = d.createElement('div'); pal.className = 'hdr-pal'; pal.hidden = true; pal.setAttribute('role', 'dialog'); pal.setAttribute('aria-label', 'Search');
      pal.innerHTML = '<div class="pbox"><div class="pin"><span aria-hidden="true">🔍</span><input type="search" placeholder="Search players, pages and settings" aria-label="Search players, pages and settings" autocomplete="off" enterkeyhint="go"><button type="button" class="pclose" aria-label="Close search">✕</button></div><ul></ul><div class="pft" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></div></div>';
      d.body.appendChild(pal);
      pal.addEventListener('click', (e) => { if (e.target === pal || e.target.closest('.pclose')) closePal(); if (e.target.closest('.pclr')) { e.preventDefault(); forgetRecents(); drawPal(); return; } const a = e.target.closest('a[data-act]'); if (a) { e.preventDefault(); go(results.find((r) => r.act === a.dataset.act)); return; } const l = e.target.closest('li a[href]'); if (l && !l.dataset.act) remember(results.find((r) => r.href === l.getAttribute('href')) || {}); });
      pal.querySelector('input').addEventListener('input', drawPal);
    }
    closeMenu(); pal.hidden = false; const input = pal.querySelector('input'); input.value = ''; drawPal();
    // On touch devices, do not summon the iOS keyboard automatically: let the user tap the field.
    // This avoids viewport/compositing stalls on long, animated pages while still opening search instantly.
    d.documentElement.classList.add('hdr-lock');
    if (!matchMedia('(pointer: coarse)').matches) input.focus({ preventScroll: true });
  };
  const closePal = () => { if (pal) pal.hidden = true; d.documentElement.classList.remove('hdr-lock'); };
  d.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(d.activeElement?.tagName) || d.activeElement?.isContentEditable;
    if ((e.key === '/' && !typing) || (e.key === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); openPal(); return; }
    if (e.key === 'Escape') { if (pal && !pal.hidden) closePal(); closeMenu(); return; }
    if (!pal || pal.hidden || !results.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      [...pal.querySelectorAll('li a')].forEach((a, i) => { a.classList.toggle('sel', i === sel); if (i === sel) a.scrollIntoView({ block: 'nearest' }); });
    }
    if (e.key === 'Enter' && results[sel]) { e.preventDefault(); go(results[sel]); }
  });

  // ---------- account chip + dropdown ----------
  const viewAs = () => A?.viewAs || '', homeRole = () => (A?.role === 'manager' ? 'manager' : 'owner');
  const realOwner = () => !!(A && A.session && A.realAs === 'owner');
  const since = (t) => { const m = Math.max(1, Math.round((Date.now() - t) / 60e3)); return m < 60 ? `${m} min ago` : '1 h ago'; };
  const person = (u, sub) => `<li><span class="pav">${u.a ? `<img src="${esc(u.a)}" alt="" width="28" height="28" loading="lazy">` : esc((u.n || '?')[0].toUpperCase())}</span><span class="pn">${esc(u.n || 'Member')}</span><small>${esc(sub)}</small></li>`;
  const paintPanel = () => {
    if (pill && state.ok) { pill.hidden = false; pill.querySelector('b').textContent = String(state.online); pill.setAttribute('aria-label', `${state.online} online now`); }
    if (!panel) return;
    const on = state.people, va = viewAs();
    panel.innerHTML = `<div class="ph"><span class="pav big">${A.avatar ? `<img src="${esc(A.avatar)}" alt="" width="44" height="44">` : esc((A.name || 'M')[0].toUpperCase())}</span><div><b>${esc(A.name || 'Member')}</b><small>${esc(A.roleLabel || (A.role === 'owner' ? 'Founder' : A.role === 'manager' ? 'Manager' : 'Member'))} · Discord</small></div></div>
${state.ok ? `<div class="ps"><h4>🟢 ${state.online} online now</h4>${on.length ? `<ul class="pl">${on.slice(0, 8).map((u) => person(u, u.id === A.session?.u ? 'you' : 'now')).join('')}</ul>${on.length > 8 ? `<p class="pm">+ ${on.length - 8} more</p>` : ''}` : `<p class="pm">Nobody else is on right now.</p>`}
${state.recent.length ? `<h4>🕐 Earlier this hour</h4><ul class="pl">${state.recent.slice(0, 4).map((u) => person(u, since(u.at))).join('')}</ul>` : ''}
</div>` : ''}
<div class="pa"><a href="hub.html"><span aria-hidden="true">🔑</span>My Locker</a><button type="button" data-motion-settings><span aria-hidden="true">🎬</span>Motion &amp; effects</button>
${realOwner() ? `<div class="pv" role="group" aria-label="Preview as"><span>👁️ Preview as</span><button type="button" data-va="" class="${va ? '' : 'on'}">${homeRole() === 'manager' ? 'Manager' : 'Owner'}</button>${A.views?.includes('manager') ? `<button type="button" data-va="manager" class="${va === 'manager' ? 'on' : ''}">Manager</button>` : ''}<button type="button" data-va="member" class="${va === 'member' ? 'on' : ''}">Member</button><button type="button" data-va="guest" class="${va === 'guest' ? 'on' : ''}">Guest</button></div>` : ''}
<button type="button" data-out class="pout"><span aria-hidden="true">🚪</span>Sign out</button></div>`;
  };
  const closeMenu = () => { if (!panel || panel.hidden) return; panel.hidden = true; box?.querySelector('.ac')?.setAttribute('aria-expanded', 'false'); };
  const toggleMenu = () => {
    if (!panel) {
      panel = d.createElement('div'); panel.className = 'hdr-menu'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Account');
      d.body.appendChild(panel);
      panel.addEventListener('click', (e) => {
        if (e.target.closest('[data-out]')) { e.preventDefault(); A.logout(); }
        const va = e.target.closest('[data-va]'); if (va) A.setView(va.dataset.va);
        if (e.target.closest('[data-motion-settings]')) closeMenu();
      });
      d.addEventListener('click', (e) => { if (panel && !panel.hidden && !panel.contains(e.target) && !box.contains(e.target)) closeMenu(); });
    }
    if (!panel.hidden) return closeMenu();
    closePal(); paintPanel(); const bb = box.getBoundingClientRect(); panel.style.top = Math.round(bb.bottom + 8) + 'px'; panel.style.maxHeight = `calc(100dvh - ${Math.round(bb.bottom + 8)}px - 12px)`; panel.hidden = false; box.querySelector('.ac').setAttribute('aria-expanded', 'true');
  };
  const apply = (p) => {
    state = { ok: true, online: (p.online || []).length, people: p.online || [], recent: p.recent || [] };
    paintPanel();
  };
  const poll = () => {
    if (!A?.session || d.hidden) return;
    A.call('/api/presence').then(apply).catch(() => A.call('/api/hub').then((h) => { state = { ...state, ok: true, online: h.online | 0, people: [], recent: [] }; paintPanel(); }).catch(() => {}));
  };

  // ---------- 🔔 bell, 💬 clubhouse button, in-app banners ----------
  const badge = (n) => (n > 9 ? '9+' : String(n || '')); // PF-031: two characters at most so the badge never widens past the button
  const dot = (el, n) => { const i = el?.querySelector('.hdr-n'); if (!i) return; i.hidden = !n; i.textContent = badge(n); };
  const SEEN = 'phoenix.nseen', seenId = () => { try { return +sessionStorage.getItem(SEEN) || 0; } catch { return 0; } };
  const setSeen = (v) => { try { sessionStorage.setItem(SEEN, String(v)); } catch {} };
  const room = (l) => (l ? window.PhoenixLinks.resolve(l) : '#bell');
  const banner = (n) => {
    if (d.querySelector(`.nx-note[data-id="${n.id}"]`) || d.querySelectorAll('.nx-note').length >= 2) return;
    const b = d.createElement('div'); b.className = 'nx-note'; b.dataset.id = n.id; b.setAttribute('role', 'status');
    b.innerHTML = `<span class="ni" aria-hidden="true">${esc(n.icon || '🔔')}</span><a href="${esc(n.ack === 'due' ? '#bell' : room(n.link))}"><b>${esc(n.title)}</b>${n.body ? `<span>${esc(String(n.body).slice(0, 90))}</span>` : ''}</a><button type="button" class="x" aria-label="Dismiss">✕</button>`;
    const out = () => { b.classList.add('out'); setTimeout(() => b.remove(), 300); };
    b.querySelector('.x').onclick = out; setTimeout(out, 9000); d.body.appendChild(b);
  };
  const pollAlerts = () => {
    if (!A?.session || d.hidden) return;
    A.call('/api/notify/count').then((c) => {
      bell.hidden = false; dot(bell, c.unread | 0 || (c.ack ? 1 : 0)); hashBell();
      if (!(c.unread > 0)) return;
      A.call('/api/notify').then((r) => {
        const fresh = (r.items || []).filter((n) => !n.read && !n.readAt && n.id > seenId() && Date.now() - n.at < 15 * 60e3).sort((a, b) => a.id - b.id);
        const top = Math.max(seenId(), ...(r.items || []).map((n) => n.id || 0));
        if (!/\/hub\.html$/.test(location.pathname)) fresh.slice(-2).forEach(banner);
        setSeen(top);
      }).catch(() => {});
    }).catch(() => {});
    A.call('/api/chats').then((r) => { chat.hidden = false; dot(chat, (r.chats || []).reduce((n, c) => n + (c.unread || 0), 0)); }).catch(() => {});
  };


  // ---------- 🔔 bell dropdown: the inbox lives here, nowhere else (settings stay in My Locker) ----------
  let bp = null, bl = [], bu = 0, bo = 0;
  const owed = () => bl.filter((n) => n.ack === 'due').length, tally = () => dot(bell, bu || owed());
  const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60e3)); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
  const bpost = (path, body) => A.call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const paintBell = () => {
    if (!bp) return;
    const list = [...bl].sort((a, b) => (b.ack === 'due') - (a.ack === 'due')), due = owed();
    const rows = list.slice(0, Math.max(30, due)).map((n) => { const to = n.link ? window.PhoenixLinks.resolve(n.link) : '', text = String(n.body || ''), need = n.ack === 'due', folds = need || n.ack === 'done' || !to || text.length > 110, on = folds && bo === n.id, tab = /^https:/.test(to) ? ' target="_blank" rel="noopener"' : '';
      const inner = `<span class="ni" aria-hidden="true">${esc(n.icon || '🔔')}</span><span class="nt"><b>${esc(n.title)}</b>${text && !on ? `<span>${esc(text.length > 110 ? text.slice(0, 109) + '…' : text)}</span>` : ''}${need && !on ? '<em>Needs your OK</em>' : ''}</span><small>${ago(n.at)}</small>`;
      const more = on ? `<div class="bx">${text ? `<p>${esc(text)}</p>` : ''}<div class="ba">${need ? `<button type="button" class="btn gold" data-ack="${n.id}">👍 Got it</button>` : n.ack === 'done' ? '<span class="pm">✅ Acknowledged</span>' : ''}${to ? `<a class="btn ghost" href="${esc(to)}" data-goto${tab}>Open ›</a>` : ''}</div></div>` : '';
      return `<li class="${n.read ? '' : 'new'}${need ? ' due' : ''}">${folds ? `<button type="button" class="bi" data-nid="${n.id}" aria-expanded="${on}">${inner}</button>${more}` : `<a class="bi" href="${esc(to)}" data-nid="${n.id}"${tab}>${inner}</a>`}</li>`; }).join('');
    bp.innerHTML = `<div class="bh"><h4>Notifications</h4>${due ? `<span class="pm">${due} need${due === 1 ? 's' : ''} your OK</span>` : ''}${bu ? '<button type="button" data-all>Mark all read</button>' : due ? '' : '<span class="pm">All caught up</span>'}</div>${rows ? `<ul class="bl">${rows}</ul>` : '<p class="pm bempty">Nothing yet. Approvals, RSVPs, mentions and replies land here.</p>'}`;
  };
  const loadBell = () => A.call('/api/notify').then((r) => { bl = r.items || []; bu = r.unread | 0; paintBell(); tally(); }).catch(() => { if (bp) bp.innerHTML = '<div class="bh"><h4>Notifications</h4></div><p class="pm bempty">Could not load. Try again in a moment.</p>'; });
  const closeBell = () => { if (!bp || bp.hidden) return; bp.hidden = true; bell?.setAttribute('aria-expanded', 'false'); };
  const toggleBell = (e) => {
    e && e.preventDefault();
    if (!bp) {
      bp = d.createElement('div'); bp.className = 'hdr-menu hdr-bellp'; bp.hidden = true; bp.setAttribute('role', 'dialog'); bp.setAttribute('aria-label', 'Notifications'); d.body.appendChild(bp);
      bp.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-all]')) { bl = bl.map((n) => ({ ...n, read: true })); bu = 0; paintBell(); tally(); bpost('/api/notify/read', { all: true }).catch(loadBell); return; }
        const ak = ev.target.closest('[data-ack]');
        if (ak) { if (ak.disabled) return; ak.disabled = true; const M = window.NorexMotion, send = () => bpost('/api/notify/ack', { id: +ak.dataset.ack });
          (M?.submit ? M.submit(ak, send) : send()).then((r) => { bl = r.items || []; bu = r.unread | 0; tally(); M?.toast('Thanks, noted', { kind: 'ok', icon: '👍' }); setTimeout(paintBell, M?.off?.() ? 0 : 500); })
            .catch((er) => { if (er.status === 409) return loadBell(); ak.disabled = false; M?.toast(er.status ? er.message : 'Not saved: the club server did not answer. Try again.', { kind: 'err' }); });
          return; }
        if (ev.target.closest('[data-goto]')) return closeBell();
        const it = ev.target.closest('[data-nid]'); if (!it) return; const id = +it.dataset.nid, n = bl.find((x) => x.id === id);
        if (n && !n.read) { n.read = true; bu = Math.max(0, bu - 1); tally(); bpost('/api/notify/read', { ids: [id] }).catch(() => {}); }
        if (it.tagName !== 'BUTTON') return closeBell();
        bo = bo === id ? 0 : id; paintBell(); bp.querySelector(`[data-nid="${id}"]`)?.focus({ preventScroll: true });
      });
      d.addEventListener('click', (ev) => { if (bp && !bp.hidden && !bp.contains(ev.target) && !bell.contains(ev.target)) closeBell(); });
    }
    if (!bp.hidden) return closeBell();
    closeMenu(); closePal(); const bb = box.getBoundingClientRect(); bp.style.top = Math.round(bb.bottom + 8) + 'px'; bp.style.maxHeight = `calc(100dvh - ${Math.round(bb.bottom + 8)}px - 12px)`; bp.hidden = false; bell.setAttribute('aria-expanded', 'true'); bo = 0; paintBell(); loadBell();
  };
  const hashBell = () => { if (location.hash === '#bell' && bell && !bell.hidden) { window.PhoenixBell.open(); try { history.replaceState(null, '', location.pathname + location.search); } catch {} } };
  window.addEventListener('hashchange', hashBell);
  window.PhoenixBell = { open: () => { if (bell && (!bp || bp.hidden)) toggleBell(); } };

  // ---------- 🔴 "N live" chip (flag memberLive; botfeat.js polls and fires nx:live). Hidden when nobody is on air; links to the strip. ----------
  const paintLive = () => {
    if (!live) return;
    const n = Math.max(0, (window.NorexBot?.live?.n) | 0), on = n > 0 && !!A?.token && (A.features || []).includes('memberLive');
    live.hidden = !on; if (!on) return;
    live.querySelector('b').textContent = String(n); live.setAttribute('aria-label', `${n} live now. See who is streaming`); live.title = n === 1 ? '1 live now' : `${n} live now`;
    live.href = d.querySelector('[data-live-strip]') ? '#live' : 'index.html#live';
  };
  d.addEventListener('nx:live', paintLive);

  // ---------- mount ----------
  const mount = () => {
    const w = wrap(); if (!w || d.getElementById('hdrR')) return;
    box = d.createElement('div'); box.id = 'hdrR'; box.className = 'hdr-r';
    box.innerHTML = '<button type="button" class="hdr-s" aria-label="Search players, pages and settings" title="Search ( / )"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg><kbd class="hdr-k" aria-hidden="true">/</kbd></button>';
    if (A?.session) {
      const ac = d.createElement('button'); ac.type = 'button'; ac.className = 'ac'; ac.setAttribute('aria-haspopup', 'dialog'); ac.setAttribute('aria-expanded', 'false'); ac.setAttribute('aria-label', `Account: ${A.name || 'Member'}`);
      ac.innerHTML = `<span class="pav">${A.avatar ? `<img src="${esc(A.avatar)}" alt="" width="34" height="34">` : esc((A.name || 'M')[0].toUpperCase())}</span><span class="acn">${esc(A.name || 'Member')}</span>`;
      pill = d.createElement('button'); pill.type = 'button'; pill.className = 'hdr-on'; pill.hidden = true; pill.title = 'Who is online'; pill.innerHTML = '<i aria-hidden="true"></i><b>0</b>'; pill.onclick = toggleMenu;
      live = d.createElement('a'); live.className = 'hdr-lv'; live.hidden = true; live.href = 'index.html#live'; live.innerHTML = '<i aria-hidden="true"></i><b>0</b><span>live</span>';
      bell = d.createElement('button'); bell.type = 'button'; bell.className = 'hdr-i hdr-bell'; bell.hidden = true; bell.setAttribute('aria-haspopup', 'dialog'); bell.setAttribute('aria-expanded', 'false'); bell.setAttribute('aria-label', 'Alerts'); bell.onclick = toggleBell; bell.title = 'Alerts'; bell.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg><i class="hdr-n" hidden></i>';
      chat = d.createElement('a'); chat.className = 'hdr-i hdr-chat'; chat.href = 'hub-clubhouse.html#ch-chat'; chat.hidden = true; chat.setAttribute('aria-label', 'Clubhouse feed and messages'); chat.title = 'Clubhouse feed & messages'; chat.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z"/></svg><i class="hdr-n" hidden></i>';
      box.append(live, pill, bell, chat); paintLive(); (A.ready || Promise.resolve()).then(paintLive); ac.onclick = toggleMenu; box.appendChild(ac);
      if (viewAs() && realOwner()) { const ribbon = d.createElement('div'); ribbon.className = 'hdr-va'; ribbon.innerHTML = `👁️ Viewing the site as a <b>${viewAs()}</b> <button type="button">${homeRole() === 'manager' ? 'Back to manager' : 'Back to owner'}</button>`; ribbon.querySelector('button').onclick = () => A.setView(''); d.body.insertBefore(ribbon, d.body.firstChild); }
      poll(); pollAlerts(); timer = setInterval(poll, 120e3); setInterval(pollAlerts, 60e3); d.addEventListener('visibilitychange', () => { if (!d.hidden) { poll(); pollAlerts(); } });
    } else if (API) {
      const a = d.createElement('a'); a.className = 'btn ghost hdr-in'; a.href = A?.loginUrl ? A.loginUrl() : '#'; a.setAttribute('data-login', ''); a.textContent = 'Sign in'; box.appendChild(a);
    }
    w.insertBefore(box, w.querySelector('.keybtn'));
    box.querySelector('.hdr-s').onclick = openPal;
  };
  d.readyState === 'loading' ? d.addEventListener('DOMContentLoaded', mount) : mount();
})();

// ?nx=<css selector> or ?nx=~<heading text>: arrive on a page already scrolled to that section (used by the Boardroom's Go to / Show me). Waits for late-rendered blocks.
(() => {
  const d = document, q = new URLSearchParams(location.search).get('nx'); if (!q) return;
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; let n = 0;
  const find = () => {
    let el = null;
    if (q[0] === '~') { const t = q.slice(1).toLowerCase(); el = [...d.querySelectorAll('h1,h2,h3,h4,.ribbon,.eyebrow,summary')].find((h) => !h.closest('[hidden]') && h.textContent.toLowerCase().includes(t)); } else { try { el = d.querySelector(q); } catch {} }
    if (el && !el.closest('[hidden]')) { const box = el.closest('section,.panel') || el; box.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); box.classList.add('nx-hit'); setTimeout(() => box.classList.add('fade'), 1200); setTimeout(() => box.classList.remove('nx-hit', 'fade'), 3800); return; }
    if (++n < 25) setTimeout(find, 250);
  };
  d.readyState === 'loading' ? d.addEventListener('DOMContentLoaded', () => setTimeout(find, 300)) : setTimeout(find, 300);
})();
// R36: headings that script mounts after load (rooms, staff panels) never skip a level for assistive tech: walked in order inside <main>, a heading that would
// jump more than one level gets aria-level = previous + 1. Attribute only, no visual change; runs after load and after the first mounts.
(() => {
  const d = document, fix = () => {
    const m = d.getElementById('main'); if (!m) return; let prev = 0;
    for (const h of m.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')) {
      if (h.closest('[hidden]')) continue;
      const a = parseInt(h.getAttribute('aria-level') || '', 10), cur = a || (/^H[1-6]$/.test(h.tagName) ? +h.tagName[1] : 2);
      if (!a && cur > prev + 1) { h.setAttribute('aria-level', String(prev + 1)); prev += 1; } else prev = cur;
    }
  };
  d.readyState === 'loading' ? d.addEventListener('DOMContentLoaded', () => setTimeout(fix, 400)) : setTimeout(fix, 400);
  for (const t of [1500, 4000]) setTimeout(fix, t);
})();
