// Real Discord sign-in for the public preview. Uses the same session key as the live site, so being signed in there signs you in here too.
// Local design builds (no NOREX_API) keep the "Preview as" bar instead.
(() => {
  const API = window.NOREX_API; if (!API) return;
  const KEY = 'phoenix_session', OLD = 'norex_session', d = document; // A2: the old key is still read
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
  const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} } };
  const hash = new URLSearchParams(location.hash.slice(1));
  const fresh = hash.get(KEY) || hash.get(OLD);
  if (fresh) ls.set(KEY, fresh);
  else if (!ls.get(KEY) && ls.get(OLD)) ls.set(KEY, ls.get(OLD)); // a sign-in from before the rename carries over once
  // D5: the #section you were on survives the round trip through Discord sign-in (saved when sign-in starts, put back when the session lands)
  const AFTER = 'nx.after', keepHash = () => { if (location.hash && !location.hash.includes(KEY)) ss.set(AFTER, JSON.stringify({ p: location.pathname, h: location.hash })); };
  let back = ''; try { const a = JSON.parse(ss.get(AFTER) || 'null'); if (fresh && a && a.p === location.pathname) back = a.h || ''; } catch {}
  if (fresh) ss.set(AFTER, null);
  d.addEventListener('click', (e) => { const a = e.target.closest?.('a[href*="/auth/login"]'); if (a) keepHash(); }, true);
  if (hash.has(KEY) || hash.has(OLD) || hash.get('phoenix_error') || hash.get('norex_error')) history.replaceState(null, '', location.pathname + location.search + back);
  const decode = (t) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
  const session = (() => { try { const t = ls.get(KEY), p = decode(t); return p.exp > Date.now() / 1000 ? { token: t, ...p } : null; } catch { return null; } })();
  if (!session) { ls.set(KEY, null); ls.set(OLD, null); }
  const role = session ? (session.role ?? (session.adm ? 'manager' : 'member')) : 'guest';
  const realAs = role === 'guest' ? 'guest' : role === 'manager' || role === 'owner' ? 'owner' : 'member'; // the page's two member tiers; the server enforces the real rules
  // 👁️ "Preview as" (#53): one choice for the whole site (phoenix.viewas). The owner can look at it as a manager, a member or a guest, a manager as a member or a guest.
  const VIEWS = role === 'owner' ? ['manager', 'member', 'guest'] : realAs === 'owner' ? ['member', 'guest'] : [];
  const viewAs = VIEWS.includes(ls.get('phoenix.viewas')) ? ls.get('phoenix.viewas') : '';
  const as = viewAs === 'manager' ? 'owner' : viewAs || realAs;
  // PF-022 step 9 – Control Center roles: owner, manager, member (guests and members use none of it). While the owner previews, the Control Center
  // shows what that role sees AND its requests carry X-View-As, so the Worker answers as that role. Real permissions never change.
  const ccView = role !== 'owner' || !viewAs ? '' : viewAs === 'manager' ? 'manager' : 'member';
  const ccRole = !session ? null : ccView || (viewAs ? 'member' : role === 'owner' || role === 'manager' ? role : 'member'); // the role the Control Center treats you as
  const setView = (v, to) => { const on = VIEWS.includes(v); ls.set('phoenix.viewas', on ? v : null); ls.set('phoenix.viewas.t', on ? String(Date.now()) : null); if (to) location.href = to; else location.reload(); };
  const loginUrl = () => { keepHash(); return `${API}/auth/login?return=${encodeURIComponent(location.href.split('#')[0])}`; };
  const logout = () => { ls.set(KEY, null); ls.set(OLD, null); ss.set('nx.me', null); location.href = 'index.html'; };
  const call = async (path, opt = {}) => { const r = await fetch(API + path, { ...opt, headers: { ...(opt.headers || {}), ...(session ? { Authorization: 'Bearer ' + session.token } : {}), ...(ccView && /staff-controlcenter/.test(location.pathname) ? { 'X-View-As': ccView } : {}) }, cache: 'no-store' }); if (!r.ok) { let m = ''; try { m = (await r.json()).error || ''; } catch {} const e = new Error(m || path + ' ' + r.status); e.status = r.status; throw e; } if (opt.method && opt.method !== 'GET') { wrote = Date.now(); ss.set('nx.wrote', String(wrote)); } return r.json(); };
  const LOOK = () => [ls.get(KEY) || '', ls.get('phoenix.viewas') || ''].join('|');
  const born = Date.now(), look = LOOK(); let wrote = 0;
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    const changed = LOOK() !== look, elsewhere = (+ss.get('nx.wrote') || 0) > Math.max(born, wrote);
    if (!changed && !elsewhere && Date.now() - born < 10 * 60e3) return;
    if (window.PhoenixDialog?.dirty()) { if (changed) window.NorexMotion?.toast('Your sign-in or preview changed. Copy your unsaved text, then reload this page.', { kind: 'err' }); return; }
    location.reload();
  });
  let cached = null; try { cached = JSON.parse(ss.get('nx.me') || 'null'); } catch {}
  if (cached && (!session || cached.u !== session.u)) cached = null;
  const Auth = window.NorexAuth = { session, token: session?.token ?? null, role, as, realAs, viewAs, views: VIEWS, ccRole, ccView, setView, player: cached?.player ?? null, name: session?.n ?? '', avatar: session?.a ?? '', loginUrl, logout, call };
  // who is this member in the club? (approved claim = their player card)
  Auth.ready = !session ? Promise.resolve() : call('/api/me').then((m) => {
    const claim = m.claim && m.claim.status === 'approved' ? m.claim.player : null;
    const next = { u: session.u, player: claim, features: m.user?.features ?? null, roleLabel: m.user?.roleLabel ?? '' };
    ss.set('nx.me', JSON.stringify(next)); Auth.features = next.features; Auth.roleLabel = next.roleLabel; Auth.prefs = m.user?.prefs ?? m.profile?.prefs ?? null; // B1: motion choice saved on the profile
    if ((cached?.player ?? null) !== claim && !ss.get('nx.reloaded')) { ss.set('nx.reloaded', '1'); location.reload(); } // first sign-in only: re-render with their card
    Auth.player = claim;
  }).catch(() => {});
  // 🐞 the owner's issue tool (live web/report.js + report.css, copied at build; flag issueTool): pin, arrow, circle, box or pen on
  // any /next/ page, type or dictate the note, Save. Notes go to POST /api/issues with the page, element, role and device, like on the live site.
  if (session && role === 'owner') Auth.ready.then(() => {
    if (!(Auth.features || []).includes('issueTool') || window.NXReport) return;
    d.head.append(Object.assign(d.createElement('link'), { rel: 'stylesheet', href: 'report.css' }));
    d.head.append(Object.assign(d.createElement('script'), { src: 'report.js', onload: () => window.NXReport?.init({
      call: (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      toast: (m) => window.NorexMotion?.toast(m, { kind: 'ok', icon: '🐞' }), role, viewAs: viewAs || null, user: { u: session.u, n: session.n } }) }));
  });
  // any [data-login] link points at Discord sign-in; the header chip, search and dropdown live in header.js
  const chip = () => [...d.querySelectorAll('[data-login]')].forEach((a) => (a.href = loginUrl()));
  d.readyState === 'loading' ? d.addEventListener('DOMContentLoaded', chip) : chip();
})();
