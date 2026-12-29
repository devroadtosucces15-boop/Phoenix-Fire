const VOID = new Set(['input', 'img', 'br', 'hr', 'link', 'meta', 'source']);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const un = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m, k) => ENT[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const camel = (k) => k.replace(/-([a-z])/g, (m, c) => c.toUpperCase()), kebab = (k) => k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

export class Ev { constructor(type, o = {}) { Object.assign(this, { type, bubbles: true, defaultPrevented: false, stopped: false }, o); } preventDefault() { this.defaultPrevented = true; } stopPropagation() { this.stopped = true; } }

class Target {
  constructor() { this.ls = []; }
  addEventListener(type, fn, o) { this.ls.push({ type, fn, cap: o === true || !!o?.capture, once: !!o?.once }); }
  removeEventListener(type, fn) { this.ls = this.ls.filter((l) => !(l.type === type && l.fn === fn)); }
  run(e, cap) { for (const l of [...this.ls]) if (l.type === e.type && (cap === undefined || l.cap === cap)) { if (l.once) this.ls = this.ls.filter((x) => x !== l); l.fn.call(this, e); } }
}

export class El extends Target {
  constructor(tag, doc) {
    super(); this.tag = tag; this.ownerDocument = doc; this.attrs = {}; this.childNodes = []; this.parentNode = null; this.nodeType = 1; this._v = null; this._c = null;
    this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
    const el = this;
    this.dataset = new Proxy({}, { get: (t, k) => (typeof k === 'string' ? el.attrs['data-' + kebab(k)] : undefined), set: (t, k, v) => { el.attrs['data-' + kebab(k)] = String(v); return true; }, has: (t, k) => 'data-' + kebab(String(k)) in el.attrs, deleteProperty: (t, k) => delete el.attrs['data-' + kebab(k)] });
    this.classList = {
      list: () => (el.attrs.class || '').split(/\s+/).filter(Boolean), contains: (c) => el.classList.list().includes(c),
      add: (...c) => { el.attrs.class = [...new Set([...el.classList.list(), ...c])].join(' '); }, remove: (...c) => { el.attrs.class = el.classList.list().filter((x) => !c.includes(x)).join(' '); },
      toggle: (c, on) => { const now = on ?? !el.classList.contains(c); now ? el.classList.add(c) : el.classList.remove(c); return now; },
    };
  }
  get tagName() { return this.tag.toUpperCase(); }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = v; }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = v; }
  get name() { return this.attrs.name || ''; } set name(v) { this.attrs.name = v; }
  get type() { return this.attrs.type || (this.tag === 'button' ? 'submit' : this.tag === 'input' ? 'text' : ''); } set type(v) { this.attrs.type = v; }
  get href() { return this.attrs.href ?? ''; } set href(v) { this.attrs.href = v; }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { this.toggleAttribute('hidden', !!v); }
  get disabled() { return 'disabled' in this.attrs; } set disabled(v) { this.toggleAttribute('disabled', !!v); }
  get checked() { return this._c ?? 'checked' in this.attrs; } set checked(v) { this._c = !!v; if (v && this.type === 'radio') for (const r of this.form?.fields() ?? []) if (r !== this && r.type === 'radio' && r.name === this.name) r._c = false; }
  get value() {
    if (this.tag === 'select') { const o = this.querySelectorAll('option'), on = o.find((x) => x._c) || (o.some((x) => x._c === false) ? null : o.find((x) => 'selected' in x.attrs)) || o[0]; return on ? on.value : ''; }
    if (this.tag === 'option') return this.attrs.value ?? this.textContent;
    return this._v ?? (this.tag === 'textarea' ? this.textContent : this.attrs.value ?? (['checkbox', 'radio'].includes(this.type) ? 'on' : ''));
  }
  set value(v) { if (this.tag === 'select') { for (const o of this.querySelectorAll('option')) o._c = o.value === String(v); } else this._v = String(v); }
  get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
  getAttribute(k) { return this.attrs[k] ?? null; } setAttribute(k, v) { this.attrs[k] = String(v); } removeAttribute(k) { delete this.attrs[k]; } hasAttribute(k) { return k in this.attrs; }
  toggleAttribute(k, on = !(k in this.attrs)) { if (on) this.attrs[k] = this.attrs[k] ?? ''; else delete this.attrs[k]; return on; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get firstChild() { return this.childNodes[0] ?? null; } get firstElementChild() { return this.children[0] ?? null; } get lastElementChild() { return this.children.at(-1) ?? null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.documentElement; }
  contains(x) { for (let n = x; n; n = n.parentNode) if (n === this) return true; return false; }
  get textContent() { return this.childNodes.map((n) => (n.nodeType === 3 ? n.data : n.textContent)).join(''); }
  set textContent(v) { this.clear(); this.childNodes = [{ nodeType: 3, data: String(v), parentNode: this }]; }
  clear() { for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; const d = this.ownerDocument; if (d.activeElement && !d.activeElement.isConnected) d.activeElement = d.body; }
  get innerHTML() { return this.childNodes.map((n) => (n.nodeType === 3 ? esc(n.data) : n.outerHTML)).join(''); }
  set innerHTML(v) { this.clear(); for (const n of parse(String(v), this.ownerDocument)) this.appendChild(n); }
  get outerHTML() { return `<${this.tag}${Object.entries(this.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}>${VOID.has(this.tag) ? '' : this.innerHTML + `</${this.tag}>`}`; }
  insertBefore(n, ref) { n.remove?.(); const i = ref ? this.childNodes.indexOf(ref) : -1; n.parentNode = this; i < 0 ? this.childNodes.push(n) : this.childNodes.splice(i, 0, n); return n; }
  appendChild(n) { return this.insertBefore(n, null); } append(...n) { n.forEach((x) => this.appendChild(x)); }
  insertAdjacentHTML(where, h) { for (const n of parse(h, this.ownerDocument)) this.appendChild(n); }
  remove() { const p = this.parentNode; if (!p) return; p.childNodes = p.childNodes.filter((x) => x !== this); this.parentNode = null; const d = this.ownerDocument; if (d.activeElement && !d.activeElement.isConnected) d.activeElement = d.body; }
  replaceWith(n) { const p = this.parentNode; p.insertBefore(n, this); this.remove(); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  matches(sel) { return sel.split(',').some((s) => hit(this, s.trim())); }
  closest(sel) { for (let n = this; n?.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) { return this.all().filter((x) => x.matches(sel)); } querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  getClientRects() { return [1]; } getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; } scrollIntoView() {} animate() { return {}; } setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  focus() { if (this.isConnected) this.ownerDocument.activeElement = this; }
  get form() { return this.attrs.form ? this.ownerDocument.getElementById(this.attrs.form) : this.closest('form'); }
  fields() { return [...this.all(), ...(this.id ? this.ownerDocument.body.all().filter((x) => x.attrs.form === this.id) : [])].filter((x) => ['input', 'select', 'textarea', 'button'].includes(x.tag)); }
  get elements() { return new Proxy({}, { get: (t, k) => this.fields().find((x) => x.name === k) }); }
  requestSubmit(submitter = null) { this.dispatchEvent(new Ev('submit', { submitter })); }
  reset() { for (const f of this.fields()) { f._v = null; f._c = null; if (f.tag === 'select') f.querySelectorAll('option').forEach((o) => { o._c = null; }); } }
  dispatchEvent(e) {
    e.target = this; const path = []; for (let n = this; n; n = n.parentNode) path.push(n); if (this.isConnected) path.push(this.ownerDocument);
    for (const n of [...path].reverse()) { if (e.stopped) return !e.defaultPrevented; n.run(e, true); } for (const n of path) { if (e.stopped) break; n.run(e, false); if (!e.bubbles) break; }
    return !e.defaultPrevented;
  }
  click() {
    if (this.disabled) return; const box = this.tag === 'input' && this.type === 'checkbox'; if (box) this.checked = !this.checked;
    const ok = this.dispatchEvent(new Ev('click')); if (box) this.dispatchEvent(new Ev('change')); if (ok && this.tag === 'button' && this.type === 'submit') this.form?.requestSubmit(this);
  }
  type_(v) { this.focus(); this.value = v; this.dispatchEvent(new Ev('input')); this.dispatchEvent(new Ev('change')); }
}

function simple(el, s) {
  const re = /^([a-z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([\^*$]?)=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]|:not\(([^)]+)\)/giy; re.lastIndex = 0; let m;
  while (re.lastIndex < s.length) {
    const at = re.lastIndex; m = re.exec(s); if (!m) throw new Error('selector ' + s + ' at ' + at);
    const [, tag, id, cls, attr, op, a, b, c, not] = m, v = a ?? b ?? c, has = el.attrs[attr];
    if (tag && el.tag !== tag.toLowerCase()) return false; if (id && el.id !== id) return false; if (cls && !el.classList.contains(cls)) return false; if (not && simple(el, not)) return false;
    if (attr && (has === undefined || (v !== undefined && !(op === '^' ? has.startsWith(v) : op === '*' ? has.includes(v) : op === '$' ? has.endsWith(v) : has === v)))) return false;
  }
  return true;
}
function hit(el, s) {
  const parts = s.replace(/\s*>\s*/g, ' > ').match(/(?:\[[^\]]*\]|[^\s[])+/g); let n = el, i = parts.length - 1;
  if (!simple(n, parts[i--])) return false;
  while (i >= 0) { if (parts[i] === '>') { i--; n = n.parentNode; if (!n?.attrs || !simple(n, parts[i--])) return false; } else { do n = n.parentNode; while (n?.attrs && !simple(n, parts[i])); if (!n?.attrs) return false; i--; } }
  return true;
}
export function parse(html, doc) {
  const top = { childNodes: [] }, stack = [top], re = /<!--[\s\S]*?-->|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</gi; let m;
  const put = (n) => { const p = stack.at(-1); n.parentNode = p === top ? null : p; p.childNodes.push(n); };
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) { const i = stack.findLastIndex((x) => x.tag === m[1].toLowerCase()); if (i > 0) stack.length = i; } else if (m[2]) {
      const el = new El(m[2].toLowerCase(), doc); for (const a of (m[3] || '').matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g)) el.attrs[a[1]] = un(a[2] ?? a[3] ?? a[4] ?? '');
      put(el); if (!VOID.has(el.tag) && !m[4]) stack.push(el);
    } else put({ nodeType: 3, data: un(m[0]) });
  }
  return top.childNodes;
}
export class Form { constructor(f) { this.list = []; for (const x of f.fields()) if (x.name && x.tag !== 'button' && !(['checkbox', 'radio'].includes(x.type) && !x.checked)) this.list.push([x.name, x.value]); } get(k) { return this.list.find(([n]) => n === k)?.[1] ?? null; } getAll(k) { return this.list.filter(([n]) => n === k).map(([, v]) => v); } has(k) { return this.list.some(([n]) => n === k); } }

export function page(body = '', { url = 'https://x.test/index.html', local = {}, session = {} } = {}) {
  const doc = new Target(); doc.documentElement = new El('html', doc); doc.head = new El('head', doc); doc.body = new El('body', doc); doc.documentElement.append(doc.head, doc.body);
  Object.assign(doc, { nodeType: 9, readyState: 'complete', hidden: false, activeElement: doc.body, createElement: (t) => new El(t, doc), getElementById: (id) => doc.documentElement.all().find((x) => x.id === id) ?? null, querySelector: (s) => doc.documentElement.querySelector(s), querySelectorAll: (s) => doc.documentElement.querySelectorAll(s) });
  const u = new URL(url), win = new Target(), nav = [], store = (o) => ({ getItem: (k) => o[k] ?? null, setItem: (k, v) => { o[k] = String(v); }, removeItem: (k) => { delete o[k]; } });
  const loc = { get href() { return u.href; }, set href(v) { nav.push(v); }, get hash() { return u.hash; }, set hash(v) { if (u.hash === v) return; u.hash = v; fire('hashchange'); }, get pathname() { return u.pathname; }, get search() { return u.search; }, hostname: u.hostname, origin: u.origin, reload: () => nav.push('reload'), replace: (v) => nav.push(v), assign: (v) => nav.push(v) };
  const fire = (type, o) => { const e = new Ev(type, o); win.run(e); return e; };
  const ctx = { document: doc, location: loc, history: { state: null, replaceState(s, t, to) { this.state = s; u.hash = to.includes('#') ? to.slice(to.indexOf('#')) : ''; }, pushState(s) { this.state = s; }, back() { this.state = null; fire('popstate'); } }, localStorage: store(local), sessionStorage: store(session), addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win), dispatchEvent: (e) => win.run(e), CustomEvent: Ev, FormData: Form, CSS: { escape: (s) => String(s) }, MutationObserver: class { observe() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => '' }), requestAnimationFrame: (f) => setTimeout(f, 0), innerWidth: 1280, innerHeight: 800, scrollY: 0, scrollTo() {}, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, console, URL, URLSearchParams, TextDecoder, Uint8Array, atob, Date, JSON, Promise, Math, performance, navigator: { userAgent: 'test' }, fetch: async () => ({ ok: false, json: async () => null }) };
  ctx.window = ctx.self = ctx; doc.body.innerHTML = body;
  return { ctx, doc, nav, local, session, fire, loc, $: doc.querySelector, $$: doc.querySelectorAll };
}
export const settle = (n = 20) => new Promise((r) => setTimeout(r, n));
