// Pro Telemetry 4-Stage Matchday Graphic Renderer (Cloudflare Worker native: pure SVG → env.IMAGES PNG → R2 env.MEDIA).
// Renders:
//   1. Roll Call (/host)       – vertical pitch with solid circular position nodes (blurred custom icon watermark),
//                                overlapping avatar pills (max 3 + +N circle), +N flex tags, 1-row-per-player roster
//                                with 5-match form dots, line readiness chips, and Pro Telemetry footer.
//   2. Provisional Lineup Call – called-up starters in gold-outlined Site Avatar / Discord PFP circles + standby bench.
//   3. Lobby Check-In          – live green/amber/dim status rings + lobby status roster + standby bench queue.
//   4. Final Official XI       – broadcast Starting XI with gold avatar circles, Captain ©, emerald/gold chemistry links,
//                                all-time stat lines, and AVG OVR / CHEM / FORM header.
//   5. Suggested XI (private)  – auto-picked Best XI from live sign-ups using all-time stats + chemistry links.
import { facesOf } from './faces.js';
import { crestData, imageData, sha } from './rosterpic.js';

const W = 940, H = 820, BANNER_H = 128, FACE_BYTES = 200e3;
const FONT = "Oswald, 'Segoe UI', Arial, Helvetica, sans-serif";

// Standalone Circular Gold-Ringed Crest Thumbnail (256×256 transparent PNG for Discord Section accessory).
// anim: { t } in [0, 1) = one frame of the looping crest GIF: the ring breathes and glows, a light sweep crosses the
// crest and three sparkles twinkle in turn. null = the still PNG.
export function crestThumbSvg(crest = null, anim = null) {
  const S = 256, c = 128;
  const t = anim && Number.isFinite(anim.t) ? ((anim.t % 1) + 1) % 1 : null;
  const wave = t == null ? 0 : (1 - Math.cos(2 * Math.PI * t)) / 2;
  let defs = `<clipPath id="pfCt"><circle cx="${c}" cy="${c}" r="106"/></clipPath>`;
  defs += `<linearGradient id="pfRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset=".5" stop-color="#f59e0b"/><stop offset="1" stop-color="#fbbf24"/></linearGradient>`;
  let body = '';
  if (t != null) {
    defs += `<filter id="pfGlow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${(5 + 5 * wave).toFixed(2)}"/></filter>`;
    body += `<circle cx="${c}" cy="${c}" r="118" fill="none" stroke="#fbbf24" stroke-width="${(8 + 8 * wave).toFixed(2)}" stroke-opacity="${(0.35 + 0.45 * wave).toFixed(3)}" filter="url(#pfGlow)"/>`;
  }
  const rr = t == null ? 120 : 116;
  body += `<circle cx="${c}" cy="${c}" r="${rr}" fill="#120d06" stroke="url(#pfRing)" stroke-width="${t == null ? 10 : 8}"/>`;
  body += `<circle cx="${c}" cy="${c}" r="108" fill="#1e1609" stroke="#fde68a" stroke-opacity="${t == null ? 0.6 : (0.45 + 0.4 * wave).toFixed(3)}" stroke-width="3"/>`;
  if (crest) {
    body += `<image href="${crest}" x="22" y="22" width="212" height="212" preserveAspectRatio="xMidYMid meet" clip-path="url(#pfCt)"/>`;
  } else {
    body += `<text x="${c}" y="152" font-size="82" font-weight="800" text-anchor="middle" fill="#fbbf24" font-family="${FONT}">PF</text>`;
  }
  if (t != null) {
    // light sweep: a soft diagonal band crosses the crest in the first 45% of the loop, then rests
    const k = Math.min(1, t / 0.45), x = -140 + k * 420;
    defs += `<linearGradient id="pfSweep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff8dc" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
    if (t < 0.45) body += `<g clip-path="url(#pfCt)"><rect x="${x.toFixed(1)}" y="-40" width="70" height="340" fill="url(#pfSweep)" transform="rotate(24 ${c} ${c})"/></g>`;
    // ring highlight running round the rim
    const per = 2 * Math.PI * rr;
    body += `<circle cx="${c}" cy="${c}" r="${rr}" fill="none" stroke="#fffbe6" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(per * 0.12).toFixed(1)} ${(per * 0.88).toFixed(1)}" stroke-dashoffset="${(-t * per).toFixed(1)}" transform="rotate(-90 ${c} ${c})"/>`;
    // three sparkles, each flashing in its own third of the loop
    [[204, 52, 0.15], [58, 74, 0.48], [196, 196, 0.8]].forEach(([sx, sy, at]) => {
      const d = Math.abs(((t - at + 1.5) % 1) - 0.5), a = Math.max(0, 1 - d / 0.12);
      if (a <= 0) return;
      const r = 4 + 10 * a;
      body += `<path d="M${sx} ${sy - r}L${sx + r * 0.22} ${sy - r * 0.22}L${sx + r} ${sy}L${sx + r * 0.22} ${sy + r * 0.22}L${sx} ${sy + r}L${sx - r * 0.22} ${sy + r * 0.22}L${sx - r} ${sy}L${sx - r * 0.22} ${sy - r * 0.22}Z" fill="#fffbe6" opacity="${a.toFixed(3)}"/>`;
    });
  }
  // animated: shrink the crest a little so the glow has room inside the square instead of being cut by its edge
  if (t != null) body = `<g transform="translate(${c} ${c}) scale(0.84) translate(${-c} ${-c})">${body}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}"><defs>${defs}</defs>${body}</svg>`;
}

// Standalone Top Header Banner SVG (1040×128): circular gold-ringed crest on left,
// PHOENIX FIRE · MATCHDAY gold pill + trophy + League Session + notes aligned on the right.
export function headerBannerSvg({ org = 'PHOENIX FIRE', title = 'League session', formation = '3-5-2', notes = '', stageLabel = 'ROLL CALL', stageColor = '#fbbf24', crest = null } = {}) {
  const orgTxt = `${plain(org, 22).toUpperCase()} · MATCHDAY`;
  const titleTxt = `${plain(title, 26).toUpperCase()} · ${formation}`;
  const noteTxt = notes ? plain(notes, 54).toUpperCase() : 'UNLIMITED SIGN-UPS · PRO TELEMETRY';
  const pillW = Math.max(158, orgTxt.length * 8.4 + 26);
  const stageW = Math.max(146, stageLabel.length * 9.6 + 32);
  let defs = `<linearGradient id="pfBanBg" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#3a2604"/><stop offset="42%" stop-color="#17140e"/><stop offset="100%" stop-color="#2b1d05"/></linearGradient>`;
  defs += `<linearGradient id="pfBanGold" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#f59e0b"/><stop offset="50%" stop-color="#fde68a"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient>`;
  defs += `<clipPath id="pfBanCrest"><circle cx="68" cy="64" r="39"/></clipPath>`;
  let body = `<rect width="${W}" height="${BANNER_H}" rx="16" fill="url(#pfBanBg)"/>`;
  body += `<rect x="0" y="0" width="${W}" height="5" fill="url(#pfBanGold)"/>`;
  // Circular gold-ringed crest on the left
  body += `<circle cx="68" cy="64" r="44" fill="#120d06" stroke="#fbbf24" stroke-width="3.2"/>`;
  body += `<circle cx="68" cy="64" r="39.5" fill="#1e1609" stroke="#fde68a" stroke-opacity="0.55" stroke-width="1.2"/>`;
  if (crest) {
    body += `<image href="${crest}" x="29" y="25" width="78" height="78" preserveAspectRatio="xMidYMid slice" clip-path="url(#pfBanCrest)"/>`;
  } else {
    body += `<text x="68" y="74" font-size="28" font-weight="800" text-anchor="middle" fill="#fbbf24" font-family="${FONT}">PF</text>`;
  }
  // Right of crest: yellow PHOENIX FIRE · MATCHDAY pill + trophy + League session + notes
  body += `<rect x="132" y="18" width="${pillW}" height="24" rx="6" fill="#f59e0b" fill-opacity="0.2" stroke="#fbbf24" stroke-opacity="0.8" stroke-width="1.2"/>`;
  body += `<text x="145" y="34.5" font-size="13" font-weight="800" letter-spacing="1.4" fill="#fde68a" font-family="${FONT}">${esc(orgTxt)}</text>`;
  body += `<g transform="translate(132,50) scale(1.25)">
    <path d="M4 2h12v5a6 6 0 0 1-12 0V2z" fill="#fbbf24" stroke="#fde68a" stroke-width="1"/>
    <path d="M4 4H1.5a2 2 0 0 0 0 4H4M16 4h2.5a2 2 0 0 1 0 4H16" fill="none" stroke="#f59e0b" stroke-width="1.5"/>
    <path d="M10 13v4M6.5 17h7" stroke="#fbbf24" stroke-width="2" stroke-linecap="round"/>
  </g>`;
  body += `<text x="166" y="75" font-size="30" font-weight="800" fill="#ffffff" font-family="${FONT}">${esc(titleTxt)}</text>`;
  body += `<text x="134" y="106" font-size="15" font-weight="700" letter-spacing="0.8" fill="#d4d4d8" font-family="${FONT}">${esc(noteTxt)}</text>`;
  // Stage badge on far right
  body += `<rect x="${W - stageW - 24}" y="42" width="${stageW}" height="44" rx="10" fill="#141008" stroke="${stageColor}" stroke-width="2.2"/>`;
  body += `<text x="${W - stageW / 2 - 24}" y="70" font-size="17" font-weight="800" text-anchor="middle" letter-spacing="1.2" fill="${stageColor}" font-family="${FONT}">${esc(stageLabel)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${BANNER_H}" viewBox="0 0 ${W} ${BANNER_H}"><defs>${defs}</defs>${body}<rect x="2" y="2" width="${W - 4}" height="${BANNER_H - 4}" rx="15" fill="none" stroke="#fbbf24" stroke-width="3.5"/></svg>`;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = (s, max = 16) => (String(s ?? '').replace(/[^\p{L}\p{N}\p{M} ._\-'|]/gu, '').replace(/\s+/g, ' ').trim() || '?').slice(0, max);
const initialOf = (s) => (plain(s, 30).match(/[\p{L}\p{N}]/gu) ?? ['?'])[0].toUpperCase();

export const CAT_STYLE = {
  att: { ring: '#ef4444', bg: '#2b1010', fill: '#f87171', badgeBg: '#ef4444', text: '#fca5a5' },
  cam: { ring: '#f59e0b', bg: '#2b1e08', fill: '#fbbf24', badgeBg: '#f59e0b', text: '#fcd34d' },
  wide: { ring: '#06b6d4', bg: '#08252d', fill: '#22d3ee', badgeBg: '#06b6d4', text: '#67e8f9' },
  cdm: { ring: '#a855f7', bg: '#211033', fill: '#c084fc', badgeBg: '#a855f7', text: '#d8b4fe' },
  def: { ring: '#22c55e', bg: '#0b2616', fill: '#4ade80', badgeBg: '#22c55e', text: '#86efac' },
  gk: { ring: '#3b82f6', bg: '#0d1d3d', fill: '#60a5fa', badgeBg: '#3b82f6', text: '#93c5fd' },
};

const AV_COLORS = ['#e53935', '#f97316', '#f59e0b', '#06b6d4', '#8b5cf6', '#ec4899', '#10b981', '#22c55e', '#3b82f6'];
const avColor = (id) => AV_COLORS[Math.abs([...String(id)].reduce((a, c) => ((a * 31) + c.charCodeAt(0)) | 0, 0)) % AV_COLORS.length];

export function slotCategory(code) {
  const c = String(code ?? '').toUpperCase();
  if (c === 'GK') return 'gk';
  if (['ST', 'LS', 'RS', 'LST', 'RST', 'CF', 'LF', 'RF', 'LW', 'RW'].includes(c)) return 'att';
  if (['CAM', 'LAM', 'RAM'].includes(c)) return 'cam';
  if (['LM', 'RM', 'LWB', 'RWB', 'LB', 'RB', 'LFB', 'RFB'].includes(c)) return 'wide';
  if (['CDM', 'LDM', 'RDM', 'LCDM', 'RCDM', 'CM', 'LCM', 'RCM'].includes(c)) return 'cdm';
  return 'def';
}

// Normalizes any formation's [slot, x, y] array into generously spaced vertical-pitch percentages (attack top, GK bottom).
export function normalizeFormationSlots(rawSlots = []) {
  if (!rawSlots.length) return [];
  const gk = rawSlots.find(([s]) => s === 'GK');
  const flipY = gk ? gk[2] < 50 : false;
  const outfield = rawSlots.filter(([s]) => s !== 'GK').map(([, , y]) => (flipY ? 100 - y : y));
  const minY = outfield.length ? Math.min(...outfield) : 15;
  const maxY = outfield.length ? Math.max(...outfield) : 75;
  const spanY = Math.max(1, maxY - minY);
  return rawSlots.map(([id, x, y]) => {
    const yyRaw = flipY ? 100 - y : y;
    const xx = Math.round((10 + (x / 100) * 80) * 10) / 10;
    const yy = id === 'GK' ? 88.5 : Math.round((10 + ((yyRaw - minY) / spanY) * 60) * 10) / 10;
    return { id, cat: slotCategory(id), x: xx, y: yy };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
}

// Maps a player's stored slot preference gracefully onto the active formation's slots.
export function mapSlotToFormation(pos, slots) {
  const code = String(pos ?? '').toUpperCase();
  if (slots.some((s) => s.id === code)) return code;
  const alts = {
    ST: ['LS', 'RS', 'CF', 'ST'], LS: ['ST', 'CF', 'LW', 'LF'], RS: ['ST', 'CF', 'RW', 'RF'],
    LST: ['LS', 'ST', 'CF'], RST: ['RS', 'ST', 'CF'],
    CAM: ['LCM', 'RCM', 'CM', 'LAM', 'RAM', 'CF'],
    LM: ['LWB', 'LW', 'LAM', 'LB', 'LCM'], RM: ['RWB', 'RW', 'RAM', 'RB', 'RCM'],
    LWB: ['LB', 'LM', 'LW', 'LCB'], RWB: ['RB', 'RM', 'RW', 'RCB'],
    LB: ['LWB', 'LCB', 'LM'], RB: ['RWB', 'RCB', 'RM'],
    LFB: ['LB', 'LWB', 'LCB', 'LM'], RFB: ['RB', 'RWB', 'RCB', 'RM'],
    CDM: ['LDM', 'RDM', 'CM', 'LCM', 'RCM', 'CB'], LDM: ['CDM', 'LCM', 'CM'], RDM: ['CDM', 'RCM', 'CM'],
    LCDM: ['LDM', 'CDM', 'LCM'], RCDM: ['RDM', 'CDM', 'RCM'],
    CM: ['LCM', 'RCM', 'CDM', 'LDM', 'RDM', 'CAM'], LCM: ['CM', 'LDM', 'CDM', 'CAM', 'LM'], RCM: ['CM', 'RDM', 'CDM', 'CAM', 'RM'],
    CB: ['LCB', 'RCB', 'CDM'], LCB: ['CB', 'LB', 'LWB'], RCB: ['CB', 'RB', 'RWB'],
    LW: ['LM', 'LF', 'LS', 'ST'], RW: ['RM', 'RF', 'RS', 'ST'],
  };
  for (const a of alts[code] ?? []) if (slots.some((s) => s.id === a)) return a;
  return slots[0]?.id ?? code;
}

// Inline SVG emblem shape for a position (used both as blurred circle watermark and crisp miniature icon on pills).
function emblemPath(id, cat, col) {
  const isRight = id.startsWith('R') && (id.endsWith('M') || id.endsWith('W') || id.endsWith('B'));
  if (cat === 'att') return `<path d="M12 3l6.8 14.5-6.8-3.4-6.8 3.4z" fill="${col}"/>`;
  if (cat === 'cam') return `<path d="M12 2.8l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.3l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z" fill="${col}"/>`;
  if (cat === 'wide') {
    return isRight
      ? `<path d="M7 5l10 7-10 7v-4.2H3v-5.6h4z" fill="${col}"/>`
      : `<path d="M17 5L7 12l10 7v-4.2h4v-5.6h-4z" fill="${col}"/>`;
  }
  if (cat === 'cdm') return `<path d="M12 2.8L20.5 12 12 21.2 3.5 12z" fill="${col}"/>`;
  if (cat === 'gk') return `<circle cx="12" cy="12" r="7.5" fill="none" stroke="${col}" stroke-width="2.6"/><circle cx="12" cy="12" r="2.8" fill="${col}"/>`;
  return `<path d="M12 3.2l7.5 2.9v5.8c0 4.6-3.2 7.8-7.5 9.2-4.3-1.4-7.5-4.6-7.5-9.2V6.1z" fill="${col}"/>`;
}

function miniIconGroup(x, y, size, id, cat) {
  const st = CAT_STYLE[cat] ?? CAT_STYLE.def;
  const sc = size / 24;
  return `<g transform="translate(${x},${y}) scale(${sc.toFixed(4)})"><rect rx="5" width="24" height="24" fill="${st.ring}"/>${emblemPath(id, cat, '#ffffff')}</g>`;
}

// 3-Pass Smart Suggested XI Solver:
//   Pass 1: Highest all-time rating among players who chose this slot as Primary.
//   Pass 2: Highest all-time rating among unplaced players who chose this slot as Flex.
//   Pass 3: 1-step Flex shift (move a starter to their Flex spot if an unplaced bench player covers their old spot).
export function solveSuggestedXI(slots, rsvps = [], statsMap = new Map()) {
  const pool = rsvps.filter((r) => r.status === 'yes').map((r) => {
    const uid = String(r.user_id ?? r.id);
    const st = statsMap.get(uid) ?? {};
    const rawPrefs = Array.isArray(r.prefs) && r.prefs.length ? r.prefs : (r.primary ? [r.primary] : []);
    const mapped = [...new Set(rawPrefs.map((p) => mapSlotToFormation(p, slots)))];
    return {
      id: uid,
      name: plain(r.name ?? r.n, 15),
      ovr: typeof st.ovr === 'number' ? st.ovr : 7.5,
      stat: st.stat ?? '',
      form: Array.isArray(st.form) ? st.form.slice(-5) : [],
      signedInAt: r.signed_in_at ?? r.first_at ?? r.at ?? 9e15,
      mapped: mapped.length ? mapped : [slots[0]?.id ?? 'ST'],
    };
  });
  const used = new Set(), assigned = {}, reasons = [];
  const byOvr = (a, b) => (b.ovr - a.ovr) || (a.signedInAt - b.signedInAt);

  for (const s of slots) {
    const cands = pool.filter((p) => !used.has(p.id) && p.mapped[0] === s.id).sort(byOvr);
    if (cands[0]) {
      assigned[s.id] = { p: cands[0], mode: 'primary' };
      used.add(cands[0].id);
      if (cands.length > 1) reasons.push(`**${s.id}:** ${cands[0].name} (${cands[0].ovr.toFixed(1)}) edges ${cands[1].name} (${cands[1].ovr.toFixed(1)})`);
    }
  }
  for (const s of slots) {
    if (assigned[s.id]) continue;
    const cands = pool.filter((p) => !used.has(p.id) && p.mapped.includes(s.id)).sort(byOvr);
    if (cands[0]) {
      assigned[s.id] = { p: cands[0], mode: 'flex' };
      used.add(cands[0].id);
      reasons.push(`**${s.id} (Flex):** ${cands[0].name} (${cands[0].ovr.toFixed(1)}) covers open slot`);
    }
  }
  for (const s of slots) {
    if (assigned[s.id]) continue;
    const benchCands = pool.filter((p) => !used.has(p.id)).sort(byOvr);
    for (const [otherSlot, pick] of Object.entries(assigned)) {
      if (!pick.p.mapped.includes(s.id)) continue;
      const repl = benchCands.find((b) => b.mapped.includes(otherSlot));
      if (repl) {
        assigned[s.id] = { p: pick.p, mode: 'flex' };
        assigned[otherSlot] = { p: repl, mode: repl.mapped[0] === otherSlot ? 'primary' : 'flex' };
        used.add(repl.id);
        reasons.push(`**${s.id} (Flex Shift):** ${pick.p.name} shifts to ${s.id}, ${repl.name} (${repl.ovr.toFixed(1)}) starts at ${otherSlot}`);
        break;
      }
    }
  }
  const bench = pool.filter((p) => !used.has(p.id)).sort((a, b) => a.signedInAt - b.signedInAt);
  const starters = Object.values(assigned).map((x) => x.p);
  const avgOvr = starters.length ? +(starters.reduce((a, b) => a + b.ovr, 0) / starters.length).toFixed(2) : null;
  return { assigned, bench, reasons, avgOvr, count: starters.length };
}

function pitchBaseSvg(px, py, pw, ph) {
  let stripes = '';
  const sh = ph / 12;
  for (let i = 0; i < 12; i++) {
    stripes += `<rect x="${px}" y="${py + i * sh}" width="${pw}" height="${sh + 0.5}" fill="${i % 2 === 0 ? '#0c2a16' : '#0f311b'}"/>`;
  }
  const m = 14, ix = px + m, iy = py + m, iw = pw - m * 2, ih = ph - m * 2;
  const cx = px + pw / 2, cy = py + ph / 2;
  return `${stripes}
    <rect x="${ix}" y="${iy}" width="${iw}" height="${ih}" rx="4" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>
    <line x1="${ix}" y1="${cy}" x2="${ix + iw}" y2="${cy}" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>
    <circle cx="${cx}" cy="${cy}" r="54" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>
    <rect x="${cx - 95}" y="${iy}" width="190" height="68" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>
    <rect x="${cx - 95}" y="${iy + ih - 68}" width="190" height="68" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>`;
}

// ---------- Custom separators and footer strips (proposal) ----------
// Thin transparent PNGs meant for a one-item media gallery: Discord stretches a gallery picture to the full panel width
// on every screen, so unlike text rules these always span edge to edge. Transparent, with amber that reads on both the
// dark and the light panel. 600 units wide, drawn at 2x.
//   style 'rule'     gold hairline that fades at both ends, small diamond in the middle
//   style 'label'    hairline · LABEL · hairline (section titles like SQUAD CONTROLS)
//   style 'ornament' hairline with three stepped diamonds
//   style 'footer'   club line on the left, a short detail on the right, hairline above
//   style 'header'   the footer's mirror for the top of the panel: club · MATCHDAY on the left, event kind and a
//                    stage pill on the right (stageColor), hairline below
export function dividerSvg({ style = 'rule', label = '', right = '', org = 'PHOENIX FIRE', motto = 'RISE. BURN. REPEAT.', stage = '', stageColor = '#e3a21a' } = {}) {
  const W = 600, H = style === 'footer' || style === 'header' ? 34 : style === 'label' ? 30 : 22, cy = style === 'footer' ? 6 : style === 'header' ? 28 : H / 2, S = 2;
  const amber = '#e3a21a', soft = '#f5c451';
  let defs = `<linearGradient id="dvL" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${amber}" stop-opacity="0"/><stop offset=".55" stop-color="${amber}" stop-opacity=".55"/><stop offset="1" stop-color="${soft}"/></linearGradient>`;
  defs += `<linearGradient id="dvR" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="${amber}" stop-opacity="0"/><stop offset=".55" stop-color="${amber}" stop-opacity=".55"/><stop offset="1" stop-color="${soft}"/></linearGradient>`;
  defs += `<linearGradient id="dvF" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${amber}" stop-opacity="0"/><stop offset=".2" stop-color="${amber}" stop-opacity=".6"/><stop offset=".8" stop-color="${amber}" stop-opacity=".6"/><stop offset="1" stop-color="${amber}" stop-opacity="0"/></linearGradient>`;
  const dia = (x, y, r, fill) => `<path d="M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z" fill="${fill}"/>`;
  let b = '';
  if (style === 'label') {
    const txt = esc(String(label).toUpperCase().slice(0, 28)), half = Math.min(250, txt.length * 5.6 + 22);
    b += `<rect x="0" y="${cy - 0.75}" width="${W / 2 - half}" height="1.5" fill="url(#dvL)"/><rect x="${W / 2 + half}" y="${cy - 0.75}" width="${W / 2 - half}" height="1.5" fill="url(#dvR)"/>`;
    b += dia(W / 2 - half + 7, cy, 3.2, soft) + dia(W / 2 + half - 7, cy, 3.2, soft);
    b += `<text x="${W / 2}" y="${cy + 5}" font-size="14" font-weight="700" letter-spacing="2.4" text-anchor="middle" fill="${amber}" font-family="${FONT}">${txt}</text>`;
  } else if (style === 'ornament') {
    b += `<rect x="0" y="${cy - 0.75}" width="${W / 2 - 34}" height="1.5" fill="url(#dvL)"/><rect x="${W / 2 + 34}" y="${cy - 0.75}" width="${W / 2 - 34}" height="1.5" fill="url(#dvR)"/>`;
    b += dia(W / 2 - 20, cy, 3, amber) + dia(W / 2, cy, 5.5, soft) + dia(W / 2 + 20, cy, 3, amber);
  } else if (style === 'header') {
    b += `<rect x="0" y="${cy - 0.6}" width="${W}" height="1.2" fill="url(#dvF)"/>`;
    b += dia(8, 12, 3, soft) + `<text x="18" y="16.5" font-size="12" font-weight="700" letter-spacing="1.6" fill="${amber}" font-family="${FONT}">${esc(org)}<tspan fill="#9aa1ab" font-weight="500" letter-spacing="1.2">\u00a0\u00a0·\u00a0\u00a0MATCHDAY</tspan></text>`;
    let x = W - 2;
    if (stage) {
      const st = esc(String(stage).toUpperCase().slice(0, 18)), w = st.length * 6.6 + 22;
      x -= w;
      b += `<rect x="${x}" y="3" width="${w}" height="18" rx="9" fill="${stageColor}" fill-opacity="0.14" stroke="${stageColor}" stroke-opacity="0.8" stroke-width="1"/>`;
      b += `<circle cx="${x + 10}" cy="12" r="2.6" fill="${stageColor}"/>`;
      b += `<text x="${x + 17}" y="16" font-size="11" font-weight="700" letter-spacing="1.2" fill="${stageColor}" font-family="${FONT}">${st}</text>`;
      x -= 10;
    }
    if (right) b += `<text x="${x}" y="16.5" font-size="12" font-weight="600" letter-spacing="1.2" text-anchor="end" fill="#9aa1ab" font-family="${FONT}">${esc(String(right).toUpperCase().slice(0, 24))}</text>`;
  } else if (style === 'footer') {
    b += `<rect x="0" y="${cy - 0.6}" width="${W}" height="1.2" fill="url(#dvF)"/>`;
    b += dia(8, 23, 3, soft) + `<text x="18" y="27.5" font-size="12" font-weight="700" letter-spacing="1.6" fill="${amber}" font-family="${FONT}">${esc(org)}<tspan fill="#9aa1ab" font-weight="500" letter-spacing="1.2">\u00a0\u00a0·\u00a0\u00a0${esc(motto)}</tspan></text>`;
    if (right) b += `<text x="${W - 4}" y="27.5" font-size="12" font-weight="600" letter-spacing="1.2" text-anchor="end" fill="#9aa1ab" font-family="${FONT}">${esc(String(right).toUpperCase().slice(0, 34))}</text>`;
  } else {
    b += `<rect x="0" y="${cy - 0.75}" width="${W / 2 - 12}" height="1.5" fill="url(#dvL)"/><rect x="${W / 2 + 12}" y="${cy - 0.75}" width="${W / 2 - 12}" height="1.5" fill="url(#dvR)"/>`;
    b += dia(W / 2, cy, 4.5, soft);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W * S}" height="${H * S}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${b}</svg>`;
}

// ---------- Stage 1: Roll Call (/host) Pro Telemetry SVG ----------
// anim: { t } in [0, 1) draws one frame of the 4-second looping GIF; null (default) = the still PNG, unchanged.
// Motion, all tied to what the card says: a steady gold glow round the frame that breathes, open positions that fade
// between their colour and grey with a ripple (the slots still to decide), a highlight that walks down the squad list
// lighting each row's rating, form dots and position, a shimmer over the filled part of the slot meter, and a footer
// that alternates between the Maybe / Out names and an animated replies bar.
export const RC_LOOP_FRAMES = 48, RC_FPS = 12;
export function rollCallSvg(model, faces = new Map(), anim = null) {
  const { formation = '3-5-2', slots = [], rsvps = [], closed = false, avgOvr = null, winForm = null } = model;
  const t = anim && Number.isFinite(anim.t) ? ((anim.t % 1) + 1) % 1 : null;
  const on = t != null;
  const breathe = on ? (1 - Math.cos(2 * Math.PI * t)) / 2 : 0;            // one slow breath per loop
  const blink = on ? (1 - Math.cos(4 * Math.PI * t)) / 2 : 0;              // two per loop, for open slots
  const mix = (a, b, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
  const f3 = (n) => Number(n).toFixed(3);
  const yes = rsvps.filter((r) => r.status === 'yes');
  const maybe = rsvps.filter((r) => r.status === 'maybe');
  const out = rsvps.filter((r) => r.status === 'no');
  const totalReplied = yes.length + maybe.length + out.length;

  const bySlot = Object.fromEntries(slots.map((s) => [s.id, { primary: [], flex: [] }]));
  const lineCnt = { att: 0, mid: 0, def: 0, gk: 0 };
  const mappedYes = yes.map((r) => {
    const raw = Array.isArray(r.prefs) && r.prefs.length ? r.prefs : (r.primary ? [r.primary] : []);
    const mapped = [...new Set((raw.length ? raw : [slots[0]?.id ?? 'ST']).map((p) => mapSlotToFormation(p, slots)))];
    const prim = mapped[0];
    if (bySlot[prim]) bySlot[prim].primary.push(r);
    mapped.slice(1).forEach((f) => { if (bySlot[f]) bySlot[f].flex.push(r); });
    const cat = slotCategory(prim);
    if (cat === 'att') lineCnt.att++;
    else if (cat === 'gk') lineCnt.gk++;
    else if (cat === 'def') lineCnt.def++;
    else lineCnt.mid++;
    return { ...r, mapped, prim, cat };
  });

  const order = Object.fromEntries(slots.map((s, i) => [s.id, i]));
  mappedYes.sort((a, b) => (order[a.prim] ?? 99) - (order[b.prim] ?? 99) || (a.signed_in_at ?? a.at ?? 0) - (b.signed_in_at ?? b.at ?? 0));
  const covered = slots.filter((s) => (bySlot[s.id]?.primary.length ?? 0) > 0).length;

  const banH = 62, footH = 44, px = 0, py = banH, pw = 516, ph = H - banH - footH;
  const rx = pw, rw = W - pw;
  let defs = '';
  let body = '';
  let clipN = 0;

  // Telemetry Top Bar: ATT/MID/DEF/GK chips left + glowing gold symbol counter + formation + X/11 FILLED right
  const barY = 0;
  body += `<rect x="0" y="0" width="${W}" height="${banH}" fill="#14161b"/>`;
  body += `<line x1="0" y1="${banH}" x2="${W}" y2="${banH}" stroke="#fbbf24" stroke-opacity="0.7" stroke-width="1.8"/>`;
  const chips = [
    ['ATT', lineCnt.att, '#ef4444'],
    ['MID', lineCnt.mid, '#a855f7'],
    ['DEF', lineCnt.def, '#22c55e'],
    ['GK', lineCnt.gk, '#3b82f6'],
  ];
  chips.forEach(([lbl, n, col], i) => {
    const cx = 14 + i * 86;
    body += `<rect x="${cx}" y="11" width="78" height="32" rx="7" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.1"/>
      <circle cx="${cx + 13}" cy="27" r="4.8" fill="${col}"/>
      <text x="${cx + 24}" y="32.5" font-size="15" font-weight="700" fill="#e4e4e7" font-family="${FONT}">${lbl} ${n}</text>`;
  });

  // Glowing gold counter with crisp vector symbols (✓ green check, ? amber question, ✕ red cross) + formation + filled badge on right
  body += `<rect x="498" y="10" width="192" height="34" rx="8" fill="#14161a" stroke="#fbbf24" stroke-opacity="0.9" stroke-width="1.6"/>`;
  body += `<circle cx="519" cy="27" r="9.5" fill="#22c55e" fill-opacity="0.22" stroke="#4ade80" stroke-width="1.3"/>`;
  body += `<path d="M514.8 27.3l2.9 2.9 5.6-5.8" fill="none" stroke="#4ade80" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  body += `<text x="534" y="32.5" font-size="16" font-weight="800" fill="#4ade80" font-family="${FONT}">${yes.length}</text>`;
  body += `<circle cx="561" cy="27" r="2" fill="#52525b"/>`;
  body += `<circle cx="578" cy="27" r="9.5" fill="#f59e0b" fill-opacity="0.22" stroke="#fbbf24" stroke-width="1.3"/>`;
  body += `<text x="578" y="32" font-size="13.5" font-weight="800" text-anchor="middle" fill="#fbbf24" font-family="${FONT}">?</text>`;
  body += `<text x="593" y="32.5" font-size="16" font-weight="800" fill="#fbbf24" font-family="${FONT}">${maybe.length}</text>`;
  body += `<circle cx="621" cy="27" r="2" fill="#52525b"/>`;
  body += `<circle cx="638" cy="27" r="9.5" fill="#ef4444" fill-opacity="0.22" stroke="#f87171" stroke-width="1.3"/>`;
  body += `<path d="M634.5 23.5l7 7M641.5 23.5l-7 7" fill="none" stroke="#f87171" stroke-width="2.2" stroke-linecap="round"/>`;
  body += `<text x="653" y="32.5" font-size="16" font-weight="800" fill="#f87171" font-family="${FONT}">${out.length}</text>`;
  body += `<rect x="700" y="10" width="110" height="34" rx="8" fill="#23262e" stroke="#f59e0b" stroke-opacity="0.5" stroke-width="1.2"/>
    <text x="755" y="32.5" font-size="15" font-weight="700" text-anchor="middle" fill="#f4f4f5" font-family="${FONT}">${esc(formation)}</text>`;
  const fillBg = closed ? '#ef4444' : covered === slots.length ? '#22c55e' : '#ffffff';
  const fillOp = closed ? '0.24' : covered === slots.length ? '0.2' : '0.07';
  const fillStroke = closed ? '#ef4444' : covered === slots.length ? '#22c55e' : '#ffffff';
  const fillStrOp = closed || covered === slots.length ? '1' : '0.24';
  const fillTxt = closed ? 'CLOSED' : `${covered}/${slots.length} FILLED`;
  body += `<rect x="818" y="10" width="108" height="34" rx="8" fill="${fillBg}" fill-opacity="${fillOp}" stroke="${fillStroke}" stroke-opacity="${fillStrOp}" stroke-width="1.2"/>
    <text x="872" y="32.5" font-size="14" font-weight="800" text-anchor="middle" fill="${closed ? '#fca5a5' : covered === slots.length ? '#86efac' : '#e5e7eb'}" font-family="${FONT}">${fillTxt}</text>`;

  // Slot meter: one segment per formation slot, lit in its line colour once someone picked it as primary.
  const segGap = 4, segW = (W - 28 - segGap * (slots.length - 1)) / Math.max(1, slots.length);
  slots.forEach((s, i) => {
    const lit = (bySlot[s.id]?.primary.length ?? 0) > 0, st = CAT_STYLE[s.cat] ?? CAT_STYLE.def;
    body += `<rect x="${(14 + i * (segW + segGap)).toFixed(1)}" y="49" width="${segW.toFixed(1)}" height="6" rx="3" fill="${lit ? st.ring : '#ffffff'}" fill-opacity="${lit ? 1 : on ? f3(0.07 + 0.1 * blink) : 0.1}"/>`;
  });
  if (on) {
    const segs = slots.map((s, i) => ((bySlot[s.id]?.primary.length ?? 0) > 0 ? `<rect x="${(14 + i * (segW + segGap)).toFixed(1)}" y="49" width="${segW.toFixed(1)}" height="6" rx="3"/>` : '')).join('');
    if (segs) {
      defs += `<clipPath id="rcSeg">${segs}</clipPath><linearGradient id="rcShine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
      body += `<rect clip-path="url(#rcSeg)" x="${(-160 + ((t * 2) % 1) * (W + 320)).toFixed(1)}" y="47" width="160" height="10" fill="url(#rcShine)"/>`;
    }
  }

  // Left Vertical Pitch
  body += pitchBaseSvg(px, py, pw, ph);
  body += `<line x1="${pw}" y1="${banH}" x2="${pw}" y2="${H - footH}" stroke="#f59e0b" stroke-opacity="0.45" stroke-width="1.5"/>`;

  // Position Nodes (solid circles + blurred custom icon watermark + overlapping max-3 avatar pill + flex tag)
  for (const s of slots) {
    const cx = Math.round(px + (s.x / 100) * pw);
    const cy = Math.round(py + (s.y / 100) * ph);
    const st = CAT_STYLE[s.cat] ?? CAT_STYLE.def;
    const d = bySlot[s.id] ?? { primary: [], flex: [] };
    const r = 32; // bigger nodes (was 26) so positions read easily on a phone
    const cid = `nc${clipN++}`;
    defs += `<clipPath id="${cid}"><circle cx="${cx}" cy="${cy}" r="${r - 1}"/></clipPath>`;
    // Circle + faded custom watermark icon (clip-path on outer <g> so transform doesn't shift clip coords)
    const open = d.primary.length === 0;
    const ring = open && on ? mix(st.ring, '#6b7280', blink) : st.ring;
    if (!open && on) body += `<circle cx="${cx}" cy="${cy}" r="${(r + 4 + 3 * breathe).toFixed(2)}" fill="${st.ring}" fill-opacity="${f3(0.12 + 0.14 * breathe)}"/>`;
    if (open && on) {
      const rp = (t * 2) % 1; // a ripple leaves the open slot twice per loop
      body += `<circle cx="${cx}" cy="${cy}" r="${(r + 2 + 18 * rp).toFixed(2)}" fill="none" stroke="${ring}" stroke-width="2" stroke-opacity="${f3(0.7 * (1 - rp))}"/>`;
    }
    body += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${open && on ? mix(st.bg, '#1f2125', blink) : st.bg}" stroke="${ring}" stroke-width="2.8"${open && on ? ' stroke-dasharray="6 4"' : ''}/>`;
    body += `<g clip-path="url(#${cid})"><g opacity="${open && on ? f3(0.34 * (1 - 0.6 * blink)) : '0.34'}" transform="translate(${cx - 28},${cy - 28}) scale(2.33)">${emblemPath(s.id, s.cat, st.fill)}</g></g>`;
    body += `<text x="${cx}" y="${cy + 6.5}" font-size="${s.id.length > 3 ? 15 : 17.5}" font-weight="800" text-anchor="middle" fill="#ffffff" font-family="${FONT}">${esc(s.id)}</text>`;

    // Side-by-side avatar pill (max 3 + +N 4th circle)
    let belowY = cy + r + 12;
    if (d.primary.length > 0) {
      const shown = d.primary.slice(0, 3);
      const extra = d.primary.length - shown.length;
      const totalDots = shown.length + (extra > 0 ? 1 : 0);
      const pillW = totalDots * 27 + 19;
      const pillX = cx - pillW / 2;
      body += `<rect x="${pillX}" y="${cy + r - 7}" width="${pillW}" height="34" rx="17" fill="#0a0705" fill-opacity="0.9" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1.2"/>`;
      shown.forEach((p, idx) => {
        const ax = pillX + 23 + idx * 27;
        const ay = cy + r + 10;
        const uri = faces.get(String(p.user_id ?? p.id));
        if (uri) {
          const aid = `av${clipN++}`;
          defs += `<clipPath id="${aid}"><circle cx="${ax}" cy="${ay}" r="13.5"/></clipPath>`;
          body += `<image href="${uri}" x="${ax - 13.5}" y="${ay - 13.5}" width="27" height="27" preserveAspectRatio="xMidYMid slice" clip-path="url(#${aid})"/>`;
          body += `<circle cx="${ax}" cy="${ay}" r="13.5" fill="none" stroke="#0a0705" stroke-width="2"/>`;
        } else {
          body += `<circle cx="${ax}" cy="${ay}" r="13.5" fill="${avColor(p.user_id ?? p.id)}" stroke="#0a0705" stroke-width="2"/>`;
          body += `<text x="${ax}" y="${ay + 5}" font-size="13.5" font-weight="800" text-anchor="middle" fill="#ffffff" font-family="${FONT}">${esc(initialOf(p.name))}</text>`;
        }
      });
      if (extra > 0) {
        const ax = pillX + 23 + shown.length * 27;
        const ay = cy + r + 10;
        body += `<circle cx="${ax}" cy="${ay}" r="14" fill="#1f2937" stroke="#f59e0b" stroke-width="1.5"/>`;
        body += `<text x="${ax}" y="${ay + 4.5}" font-size="12" font-weight="800" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">+${extra}</text>`;
      }
      belowY = cy + r + 34;
    }

    if (d.flex.length > 0) {
      body += `<rect x="${cx - 34}" y="${belowY - 2}" width="68" height="21" rx="5" fill="#140e06" fill-opacity="0.88" stroke="#f59e0b" stroke-opacity="0.5" stroke-width="1"/>`;
      body += `<text x="${cx}" y="${belowY + 13}" font-size="13" font-weight="700" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">+${d.flex.length} flex</text>`;
    } else if (d.primary.length === 0) {
      const ob = on ? mix('#ef4444', '#6b7280', blink) : '#ef4444', ot = on ? mix('#fca5a5', '#9ca3af', blink) : '#fca5a5';
      body += `<rect x="${cx - 30}" y="${belowY - 9}" width="60" height="21" rx="5" fill="${on ? mix('#300a0a', '#1f2125', blink) : '#300a0a'}" fill-opacity="0.9" stroke="${ob}" stroke-opacity="0.55" stroke-width="1"/>`;
      body += `<text x="${cx}" y="${belowY + 6}" font-size="12.5" font-weight="800" text-anchor="middle" fill="${ot}" font-family="${FONT}"${on ? ` opacity="${f3(0.55 + 0.45 * (1 - blink))}"` : ''}>OPEN</text>`;
    }
  }

  // Right Roster Panel (1 row per player, max 12 rows + overflow bar, form dots + custom position icons)
  body += `<rect x="${rx}" y="${banH}" width="${rw}" height="${ph}" fill="#111317"/>`;
  body += `<text x="${rx + 18}" y="${banH + 26}" font-size="13" font-weight="700" letter-spacing="1.2" fill="#949ba4" font-family="${FONT}">SQUAD · PRIMARY + FLEX</text>`;
  body += `<text x="${W - 18}" y="${banH + 26}" font-size="13" font-weight="700" text-anchor="end" fill="#949ba4" font-family="${FONT}">${totalReplied} REPLIED</text>`;
  body += `<line x1="${rx + 16}" y1="${banH + 36}" x2="${W - 16}" y2="${banH + 36}" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>`;

  const maxRows = 12;
  const shownPlayers = mappedYes.slice(0, maxRows);
  const hiddenCount = mappedYes.length - shownPlayers.length;
  const rowH = 44;
  const scanAt = (i) => {                                   // 0..1 how lit row i is as the highlight passes (first 70% of the loop)
    if (!on || !shownPlayers.length) return 0;
    const pos = (t / 0.7) * (shownPlayers.length + 1.5) - 0.75, d = Math.abs(pos - i);
    return t < 0.7 ? Math.max(0, 1 - d / 1.25) : 0;
  };
  shownPlayers.forEach((p, i) => {
    const ry = banH + 46 + i * rowH;
    const st = CAT_STYLE[p.cat] ?? CAT_STYLE.def;
    const lit = scanAt(i);
    body += `<rect x="${rx + 12}" y="${ry}" width="${rw - 24}" height="38" rx="7" fill="${lit ? st.ring : '#ffffff'}" fill-opacity="${lit ? f3(0.035 + 0.13 * lit) : '0.035'}"${lit ? ` stroke="${st.ring}" stroke-opacity="${f3(0.55 * lit)}" stroke-width="1.2"` : ''}/>`;
    body += `<circle cx="${rx + 24}" cy="${ry + 19}" r="4.5" fill="${st.ring}"/>`;
    body += `<text x="${rx + 36}" y="${ry + 24.5}" font-size="16.5" font-weight="700" fill="#f3f4f6" font-family="${FONT}">${esc(plain(p.name, 13))}</text>`;

    // Per-player Average Rating pill + rating-colored 5-match dots (green >=8.0, amber 7.0-7.9, red <7.0)
    const avgVal = typeof p.avg === 'number' && p.avg > 0 ? p.avg : null;
    if (avgVal != null) {
      const ac = avgVal >= 8.0 ? '#4ade80' : avgVal >= 7.0 ? '#fbbf24' : '#f87171';
      body += `<rect x="${rx + 150}" y="${ry + 7.5}" width="42" height="23" rx="5" fill="${ac}" fill-opacity="${f3(0.18 + 0.3 * lit)}" stroke="${ac}" stroke-opacity="${f3(0.65 + 0.35 * lit)}" stroke-width="${(1.1 + 0.9 * lit).toFixed(2)}"/>`;
      body += `<text x="${rx + 171}" y="${ry + 23.5}" font-size="13.5" font-weight="800" text-anchor="middle" fill="${ac}" font-family="${FONT}">${avgVal.toFixed(1)}</text>`;
    }
    const form = Array.isArray(p.form) ? p.form.slice(-5) : [];
    const dotX0 = avgVal != null ? rx + 200 : rx + 168;
    form.forEach((f, fi) => {
      const fc = f === 'W' || f === 'G' ? '#4ade80' : f === 'D' || f === 'Y' ? '#fbbf24' : '#f87171';
      // form dots pop one after another as the highlight reaches the row
      const pop = lit ? Math.max(0, Math.min(1, lit * 2.2 - fi * 0.28)) : 0;
      body += `<circle cx="${dotX0 + fi * 9.5}" cy="${ry + 19}" r="${(3.5 + 1.3 * pop).toFixed(2)}" fill="${fc}"/>`;
    });

    // Primary badge (with custom position icon) + Flex pills right-aligned
    let tagX = W - 16;
    const flex = p.mapped.slice(1, 3).reverse();
    for (const fl of flex) {
      const fw = Math.max(38, fl.length * 8.2 + 14);
      tagX -= fw;
      body += `<rect x="${tagX}" y="${ry + 7.5}" width="${fw}" height="23" rx="5" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.15" stroke-width="1"/>`;
      body += `<text x="${tagX + fw / 2}" y="${ry + 23}" font-size="12" font-weight="700" text-anchor="middle" fill="#a1a1aa" font-family="${FONT}">${esc(fl)}</text>`;
      tagX -= 5;
    }
    const pwBadge = Math.max(60, p.prim.length * 9.5 + 30);
    tagX -= pwBadge;
    body += `<rect x="${tagX}" y="${ry + 6.5}" width="${pwBadge}" height="25" rx="6" fill="${st.badgeBg}" fill-opacity="${f3(0.26 + 0.4 * lit)}" stroke="${st.ring}" stroke-width="${(1.3 + lit).toFixed(2)}"/>`;
    body += miniIconGroup(tagX + 5, ry + 11, 16, p.prim, p.cat);
    body += `<text x="${tagX + 26}" y="${ry + 23.5}" font-size="13.5" font-weight="800" fill="${st.text}" font-family="${FONT}">${esc(p.prim)}</text>`;
  });

  if (hiddenCount > 0) {
    const oy = banH + 46 + maxRows * rowH;
    body += `<rect x="${rx + 14}" y="${oy}" width="${rw - 28}" height="28" rx="6" fill="#f59e0b" fill-opacity="0.14" stroke="#f59e0b" stroke-opacity="0.55" stroke-dasharray="4 3" stroke-width="1.2"/>`;
    body += `<text x="${rx + rw / 2}" y="${oy + 19}" font-size="13" font-weight="800" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">+${hiddenCount} MORE SIGNED UP · TAP ROSTER FOR FULL LIST</text>`;
  }

  // Maybe / Out footer inside roster panel
  const fy = H - footH - 58;
  body += `<line x1="${rx + 16}" y1="${fy}" x2="${W - 16}" y2="${fy}" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1"/>`;
  const mNames = maybe.slice(0, 6).map((x) => plain(x.name, 12)).join(', ') + (maybe.length > 6 ? ` +${maybe.length - 6}` : '');
  const oNames = out.slice(0, 6).map((x) => plain(x.name, 12)).join(', ') + (out.length > 6 ? ` +${out.length - 6}` : '');
  // Two views share this strip in the GIF: the Maybe / Out names (first half) and a replies bar that grows in (second half).
  const vB = on ? Math.max(0, Math.min(1, (t - 0.47) / 0.06)) * Math.max(0, Math.min(1, (0.99 - t) / 0.04)) : 0;
  const vA = on ? 1 - vB : 1;
  if (vA > 0.01) {
    body += `<g opacity="${f3(vA)}"><text x="${rx + 18}" y="${fy + 21}" font-size="13" fill="#9ca3af" font-family="${FONT}"><tspan fill="#fbbf24" font-weight="700">Maybe (${maybe.length}): </tspan>${esc(mNames || 'None')}</text>`;
    body += `<text x="${rx + 18}" y="${fy + 42}" font-size="13" fill="#9ca3af" font-family="${FONT}"><tspan fill="#f87171" font-weight="700">Out (${out.length}): </tspan>${esc(oNames || 'None')}</text></g>`;
  }
  if (vB > 0.01) {
    const grow = Math.max(0, Math.min(1, (t - 0.5) / 0.22)), ease = 1 - (1 - grow) ** 3;
    const bx = rx + 18, bw = rw - 36, total = Math.max(1, totalReplied);
    let x = bx;
    let bar = `<rect x="${bx}" y="${fy + 9}" width="${bw}" height="12" rx="6" fill="#ffffff" fill-opacity="0.06"/>`;
    for (const [n, col] of [[yes.length, '#22c55e'], [maybe.length, '#f59e0b'], [out.length, '#ef4444']]) {
      const w = (n / total) * bw * ease;
      if (w > 0.5) bar += `<rect x="${x.toFixed(1)}" y="${fy + 9}" width="${w.toFixed(1)}" height="12" fill="${col}"/>`;
      x += w;
    }
    defs += `<clipPath id="rcBar"><rect x="${bx}" y="${fy + 9}" width="${bw}" height="12" rx="6"/></clipPath>`;
    body += `<g opacity="${f3(vB)}"><g clip-path="url(#rcBar)">${bar}</g>`;
    const pct = (n) => Math.round((n / total) * 100 * ease);
    body += `<text x="${bx}" y="${fy + 42}" font-size="13" font-weight="700" font-family="${FONT}"><tspan fill="#4ade80">IN ${yes.length} · ${pct(yes.length)}%</tspan><tspan fill="#52525b">   </tspan><tspan fill="#fbbf24">MAYBE ${maybe.length}</tspan><tspan fill="#52525b">   </tspan><tspan fill="#f87171">OUT ${out.length}</tspan></text>`;
    body += `<text x="${W - 18}" y="${fy + 42}" font-size="12.5" font-weight="700" text-anchor="end" fill="#9ca3af" font-family="${FONT}">${totalReplied} REPLIED</text></g>`;
  }

  // Bottom Pro Telemetry Strip
  body += `<rect x="0" y="${H - footH}" width="${W}" height="${footH}" fill="#14161b"/>`;
  body += `<line x1="0" y1="${H - footH}" x2="${W}" y2="${H - footH}" stroke="#f59e0b" stroke-opacity="0.38" stroke-width="1.2"/>`;
  const teleText = `PRO TELEMETRY · ${avgOvr ? `Projected XI Avg ${avgOvr}` : `${yes.length} Players Ready`}${winForm != null ? ` · ${winForm}% Recent Win Form` : ''}`;
  body += `<text x="20" y="${H - 14}" font-size="14" font-weight="700" fill="#fbbf24" font-family="${FONT}">${esc(teleText)}</text>`;
  body += `<text x="${W - 20}" y="${H - 14}" font-size="13" font-weight="600" text-anchor="end" fill="#a1a1aa" font-family="${FONT}">Chem Links Active in Suggested XI</text>`;

  let frame = `<rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="15" fill="none" stroke="#fbbf24" stroke-width="3.5"/><rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="12" fill="none" stroke="#f59e0b" stroke-opacity="0.28" stroke-width="1"/>`;
  if (on) {
    defs += `<filter id="rcGlow" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${(4 + 4 * breathe).toFixed(2)}"/></filter>`;
    frame = `<rect x="4" y="4" width="${W - 8}" height="${H - 8}" rx="14" fill="none" stroke="#fbbf24" stroke-width="${(7 + 6 * breathe).toFixed(2)}" stroke-opacity="${f3(0.35 + 0.4 * breathe)}" filter="url(#rcGlow)"/>`
      + `<rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="15" fill="none" stroke="${mix('#f59e0b', '#fde68a', breathe)}" stroke-width="3.5"/>`
      + `<rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="12" fill="none" stroke="#fde68a" stroke-opacity="${f3(0.18 + 0.3 * breathe)}" stroke-width="1"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs><rect width="${W}" height="${H}" rx="16" fill="#0b0c0e"/>${body}${frame}</svg>`;
}

// ---------- Stages 2, 3, 4 & Private Suggested XI SVG ----------
// mode: 'suggested' | 'call' (Provisional Lineup Call) | 'checkin' (Live Lobby Check-In) | 'final' (Official Confirmed XI)
export function lineupStageSvg(model, faces = new Map()) {
  const {
    mode = 'final', formation = '3-5-2', slots = [], assigned = {}, bench = [],
    checkinMap = new Map(), avgOvr = null, chemScore = 90, winForm = null, captainId = null,
  } = model;
  const isCheckin = mode === 'checkin';
  const isCall = mode === 'call';
  const isFinal = mode === 'final';
  const showChem = isFinal || mode === 'suggested';
  const banH = 62, footH = 44, px = 0, py = banH, pw = 516, ph = H - banH - footH;
  const rx = pw, rw = W - pw;
  let defs = '';
  let body = '';
  let clipN = 0;

  const starters = slots.map((s) => ({ s, pick: assigned[s.id] })).filter((x) => x.pick);
  const stOf = (id) => checkinMap.get(String(id)) ?? 'wait';
  const readyCnt = starters.filter((x) => stOf(x.pick.p.id) === 'ready').length;
  const lateCnt = starters.filter((x) => stOf(x.pick.p.id) === 'late').length;
  const waitCnt = starters.length - readyCnt - lateCnt;

  // Telemetry Top Bar
  const barY = 0;
  body += `<rect x="0" y="0" width="${W}" height="${banH}" fill="#14161b"/>`;
  body += `<line x1="0" y1="${banH}" x2="${W}" y2="${banH}" stroke="#fbbf24" stroke-opacity="0.7" stroke-width="1.8"/>`;
  if (isCheckin) {
    body += `<rect x="14" y="15" width="124" height="32" rx="7" fill="#22c55e" fill-opacity="0.16" stroke="#22c55e" stroke-width="1.2"/><text x="76" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#86efac" font-family="${FONT}">${readyCnt} IN LOBBY</text>`;
    body += `<rect x="146" y="15" width="92" height="32" rx="7" fill="#f59e0b" fill-opacity="0.16" stroke="#f59e0b" stroke-width="1.2"/><text x="192" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">${lateCnt} LATE</text>`;
    body += `<rect x="246" y="15" width="112" height="32" rx="7" fill="#71717a" fill-opacity="0.2" stroke="#52525b" stroke-width="1.2"/><text x="302" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#a1a1aa" font-family="${FONT}">${waitCnt} WAITING</text>`;
  } else if (isCall) {
    body += `<rect x="14" y="15" width="144" height="32" rx="7" fill="#f59e0b" fill-opacity="0.16" stroke="#f59e0b" stroke-width="1.2"/><text x="86" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">${starters.length} CALLED UP</text>`;
    body += `<rect x="166" y="15" width="124" height="32" rx="7" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.15" stroke-width="1"/><text x="228" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#e4e4e7" font-family="${FONT}">${bench.length} STANDBY</text>`;
  } else {
    body += `<rect x="14" y="15" width="134" height="32" rx="7" fill="#22c55e" fill-opacity="0.16" stroke="#4ade80" stroke-width="1.2"/><text x="81" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#86efac" font-family="${FONT}">AVG OVR ${avgOvr ?? '—'}</text>`;
    body += `<rect x="156" y="15" width="100" height="32" rx="7" fill="#f59e0b" fill-opacity="0.16" stroke="#f59e0b" stroke-width="1.2"/><text x="206" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">CHEM ${chemScore}</text>`;
    if (winForm != null) body += `<rect x="264" y="15" width="106" height="32" rx="7" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.15" stroke-width="1"/><text x="317" y="36.5" font-size="14.5" font-weight="700" text-anchor="middle" fill="#e4e4e7" font-family="${FONT}">${winForm}% FORM</text>`;
  }

  body += `<rect x="668" y="14" width="118" height="34" rx="8" fill="#23262e" stroke="#f59e0b" stroke-opacity="0.5" stroke-width="1.2"/><text x="727" y="36.5" font-size="15" font-weight="700" text-anchor="middle" fill="#f4f4f5" font-family="${FONT}">${esc(formation)}</text>`;
  const stageBadge = isCheckin ? `${readyCnt}/${starters.length} READY` : isCall ? 'PROVISIONAL' : mode === 'suggested' ? 'SUGGESTED XI' : 'FINAL XI';
  const sbCol = isFinal ? '#4ade80' : isCall ? '#fcd34d' : '#fde68a';
  body += `<rect x="794" y="14" width="132" height="34" rx="8" fill="#f59e0b" fill-opacity="0.14" stroke="${sbCol}" stroke-width="1.3"/><text x="860" y="36.5" font-size="14" font-weight="800" text-anchor="middle" fill="${sbCol}" font-family="${FONT}">${stageBadge}</text>`;

  // Left Pitch + Chemistry Link Lines
  body += pitchBaseSvg(px, py, pw, ph);
  body += `<line x1="${pw}" y1="${banH}" x2="${pw}" y2="${H - footH}" stroke="#f59e0b" stroke-opacity="0.45" stroke-width="1.5"/>`;

  if (showChem) {
    const filled = slots.filter((s) => assigned[s.id]);
    for (let i = 0; i < filled.length; i++) {
      for (let j = i + 1; j < filled.length; j++) {
        const a = filled[i], b = filled[j];
        if (Math.hypot(a.x - b.x, a.y - b.y) < 34) {
          const avg = ((assigned[a.id].p.ovr ?? 7.5) + (assigned[b.id].p.ovr ?? 7.5)) / 2;
          const col = avg >= 8.3 ? '#4ade80' : '#fbbf24';
          const x1 = px + (a.x / 100) * pw, y1 = py + (a.y / 100) * ph;
          const x2 = px + (b.x / 100) * pw, y2 = py + (b.y / 100) * ph;
          body += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${col}" stroke-width="2.5" stroke-opacity="0.58"${avg >= 8.3 ? '' : ' stroke-dasharray="6 4"'}/>`;
        }
      }
    }
  }

  // Starter Nodes: Gold-outlined Site Avatar / Discord PFP circles + Nameplate pill ([Icon] Name OVR)
  for (const s of slots) {
    const cx = Math.round(px + (s.x / 100) * pw);
    const cy = Math.round(py + (s.y / 100) * ph);
    const pick = assigned[s.id];
    const st = CAT_STYLE[s.cat] ?? CAT_STYLE.def;
    if (!pick) {
      body += `<circle cx="${cx}" cy="${cy}" r="24" fill="${st.bg}" stroke="${st.ring}" stroke-width="2.4"/>`;
      body += `<text x="${cx}" y="${cy + 5}" font-size="13" font-weight="800" text-anchor="middle" fill="#ffffff" font-family="${FONT}">${esc(s.id)}</text>`;
      body += `<rect x="${cx - 24}" y="${cy + 22}" width="48" height="17" rx="5" fill="#300a0a" fill-opacity="0.9" stroke="#ef4444" stroke-opacity="0.55"/><text x="${cx}" y="${cy + 34}" font-size="10" font-weight="800" text-anchor="middle" fill="#fca5a5" font-family="${FONT}">OPEN</text>`;
      continue;
    }
    const p = pick.p;
    const ciState = stOf(p.id);
    const ringCol = isCheckin ? (ciState === 'ready' ? '#22c55e' : ciState === 'late' ? '#f59e0b' : '#52525b') : '#f59e0b';
    const r = 25;
    const uri = faces.get(String(p.id));
    const cid = `xa${clipN++}`;
    defs += `<clipPath id="${cid}"><circle cx="${cx}" cy="${cy}" r="${r - 1.5}"/></clipPath>`;
    if (uri) {
      body += `<image href="${uri}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"${isCheckin && ciState === 'wait' ? ' opacity="0.55"' : ''}/>`;
    } else {
      body += `<circle cx="${cx}" cy="${cy}" r="${r - 1.5}" fill="${avColor(p.id)}"${isCheckin && ciState === 'wait' ? ' opacity="0.55"' : ''}/>`;
      body += `<text x="${cx}" y="${cy + 7}" font-size="19" font-weight="800" text-anchor="middle" fill="#ffffff" font-family="${FONT}">${esc(initialOf(p.name))}</text>`;
    }
    body += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ringCol}" stroke-width="3"/>`;

    if (captainId && String(p.id) === String(captainId) && !isCheckin) {
      body += `<circle cx="${cx - 19}" cy="${cy - 18}" r="9" fill="#f59e0b" stroke="#0b0c0e" stroke-width="2"/><text x="${cx - 19}" y="${cy - 14.5}" font-size="11" font-weight="900" text-anchor="middle" fill="#0a0705" font-family="${FONT}">C</text>`;
    }
    if (isCheckin) {
      const dg = ciState === 'ready' ? '✓' : ciState === 'late' ? '!' : '·';
      body += `<circle cx="${cx + 19}" cy="${cy - 18}" r="9" fill="${ringCol}" stroke="#0b0c0e" stroke-width="2"/><text x="${cx + 19}" y="${cy - 14.5}" font-size="11" font-weight="900" text-anchor="middle" fill="${ciState === 'late' ? '#111' : '#fff'}" font-family="${FONT}">${dg}</text>`;
    }

    // Nameplate pill: [Custom Position Icon] · Name · OVR
    const nm = plain(p.name, 10);
    const rtTxt = isCheckin ? '' : ` ${(p.ovr ?? 7.5).toFixed(1)}`;
    const pillW = Math.max(82, 24 + (nm.length + rtTxt.length) * 7.6);
    const pillX = cx - pillW / 2, pillY = cy + r - 7;
    body += `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="23" rx="11.5" fill="#0a0705" fill-opacity="0.92" stroke="#fbbf24" stroke-opacity="0.48" stroke-width="1.2"/>`;
    body += miniIconGroup(pillX + 4, pillY + 3.5, 16, s.id, s.cat);
    body += `<text x="${pillX + 24}" y="${pillY + 15.5}" font-size="12.5" font-weight="800" fill="#f3f4f6" font-family="${FONT}">${esc(nm)}${rtTxt ? `<tspan fill="${pick.mode === 'flex' ? '#fcd34d' : '#4ade80'}">${esc(rtTxt)}</tspan>` : ''}</text>`;
  }

  // Right Panel
  body += `<rect x="${rx}" y="${banH}" width="${rw}" height="${ph}" fill="#111317"/>`;
  const rHead = isCheckin ? 'STARTING XI · LOBBY STATUS' : isCall ? 'PROVISIONAL XI · CALLED UP' : 'OFFICIAL XI · ALL-TIME STATS';
  body += `<text x="${rx + 18}" y="${banH + 26}" font-size="13" font-weight="700" letter-spacing="1.2" fill="#949ba4" font-family="${FONT}">${rHead}</text>`;
  body += `<text x="${W - 18}" y="${banH + 26}" font-size="13" font-weight="700" text-anchor="end" fill="#fbbf24" font-family="${FONT}">${starters.length}/${slots.length}</text>`;
  body += `<line x1="${rx + 16}" y1="${banH + 36}" x2="${W - 16}" y2="${banH + 36}" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>`;

  starters.slice(0, 11).forEach(({ s, pick }, i) => {
    const ry = banH + 46 + i * 42;
    const st = CAT_STYLE[s.cat] ?? CAT_STYLE.def;
    const p = pick.p;
    body += `<rect x="${rx + 14}" y="${ry}" width="${rw - 28}" height="36" rx="6" fill="#ffffff" fill-opacity="0.03"/>`;
    body += `<rect x="${rx + 20}" y="${ry + 6.5}" width="64" height="23" rx="5" fill="${st.badgeBg}" fill-opacity="0.26" stroke="${st.ring}" stroke-width="1.2"/>`;
    body += miniIconGroup(rx + 24, ry + 10, 16, s.id, s.cat);
    body += `<text x="${rx + 45}" y="${ry + 22.5}" font-size="12" font-weight="800" fill="${st.text}" font-family="${FONT}">${esc(s.id)}</text>`;
    body += `<text x="${rx + 94}" y="${ry + 23}" font-size="15" font-weight="700" fill="#f3f4f6" font-family="${FONT}">${esc(plain(p.name, 14))}${captainId && String(p.id) === String(captainId) ? ' (C)' : ''}</text>`;

    if (isCheckin) {
      const ci = stOf(p.id);
      const cbg = ci === 'ready' ? '#22c55e' : ci === 'late' ? '#f59e0b' : '#71717a';
      const cst = ci === 'ready' ? '#22c55e' : ci === 'late' ? '#f59e0b' : '#52525b';
      const ctx = ci === 'ready' ? 'IN LOBBY' : ci === 'late' ? 'LATE' : 'WAITING';
      body += `<rect x="${W - 104}" y="${ry + 7}" width="84" height="22" rx="5" fill="${cbg}" fill-opacity="0.2" stroke="${cst}" stroke-width="1.1"/><text x="${W - 62}" y="${ry + 22}" font-size="11.5" font-weight="800" text-anchor="middle" fill="${ci === 'ready' ? '#86efac' : ci === 'late' ? '#fcd34d' : '#a1a1aa'}" font-family="${FONT}">${ctx}</text>`;
    } else if (isCall) {
      body += `<rect x="${W - 108}" y="${ry + 7}" width="88" height="22" rx="5" fill="#f59e0b" fill-opacity="0.18" stroke="#f59e0b" stroke-width="1.1"/><text x="${W - 64}" y="${ry + 22}" font-size="11.5" font-weight="800" text-anchor="middle" fill="#fcd34d" font-family="${FONT}">CALLED UP</text>`;
    } else {
      if (p.stat) body += `<text x="${W - 66}" y="${ry + 23}" font-size="12.5" text-anchor="end" fill="#94a3b8" font-family="${FONT}">${esc(p.stat)}</text>`;
      body += `<rect x="${W - 58}" y="${ry + 7}" width="38" height="22" rx="5" fill="#4ade80" fill-opacity="0.14" stroke="#4ade80" stroke-opacity="0.45" stroke-width="1.1"/><text x="${W - 39}" y="${ry + 22}" font-size="12.5" font-weight="800" text-anchor="middle" fill="#4ade80" font-family="${FONT}">${(p.ovr ?? 7.5).toFixed(1)}</text>`;
    }
  });

  // Bench footer inside right panel
  const fy = H - footH - 42;
  body += `<line x1="${rx + 16}" y1="${fy}" x2="${W - 16}" y2="${fy}" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1"/>`;
  const bTxt = bench.slice(0, 5).map((b) => `${plain(b.name, 12)} (${b.mapped?.[0] ?? ''})`).join(', ') + (bench.length > 5 ? ` +${bench.length - 5}` : '');
  body += `<text x="${rx + 18}" y="${fy + 25}" font-size="13" fill="#9ca3af" font-family="${FONT}"><tspan fill="#e5e7eb" font-weight="700">Bench (${bench.length}): </tspan>${esc(bTxt || 'None')}</text>`;

  // Bottom Telemetry Strip
  body += `<rect x="0" y="${H - footH}" width="${W}" height="${footH}" fill="#14161b"/>`;
  body += `<line x1="0" y1="${H - footH}" x2="${W}" y2="${H - footH}" stroke="#f59e0b" stroke-opacity="0.38" stroke-width="1.2"/>`;
  const stripTxt = isCheckin
    ? 'OPEN RULE: Manager trigger or auto 15m before kickoff · 5–10m grace period'
    : isCall
    ? 'PROVISIONAL CALL-UP: Called-up starters & standby bench must check in before kickoff'
    : 'CONFIRMED XI: Green links = High Duo Chem · Gold = Solid Chem · Auto-fallback verified by manager';
  body += `<text x="20" y="${H - 14}" font-size="13.5" font-weight="700" fill="${isFinal ? '#4ade80' : '#fbbf24'}" font-family="${FONT}">${esc(stripTxt)}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs><rect width="${W}" height="${H}" rx="16" fill="#0b0c0e"/>${body}<rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="15" fill="none" stroke="#fbbf24" stroke-width="3.5"/><rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="12" fill="none" stroke="#f59e0b" stroke-opacity="0.28" stroke-width="1"/></svg>`;
}

const faceData = (url) => (url ? imageData(/^https:\/\/cdn\.discordapp\.com\//.test(url) && !url.includes('?') ? `${url}?size=128` : url, FACE_BYTES) : null);

let clubMemo = null;
async function loadClubMatches(env) {
  const site = String(env?.SITE_URL || '').replace(/\/?$/, '/');
  if (!site) return [];
  if (clubMemo?.site === site && Date.now() - clubMemo.at < 10 * 60e3) return clubMemo.matches;
  try {
    const r = await fetch(`${site}api/club.json`, { signal: AbortSignal.timeout(3000) });
    const d = r.ok ? await r.json().catch(() => null) : null;
    const matches = Array.isArray(d?.matches) ? d.matches : [];
    clubMemo = { site, at: Date.now(), matches };
    return matches;
  } catch { return clubMemo?.matches ?? []; }
}

async function enrichRollCallForm(env, model) {
  if (!Array.isArray(model?.rsvps) || !model.rsvps.length) return model;
  if (model.rsvps.some((r) => Array.isArray(r.form) && r.form.length)) return model;
  const matches = await loadClubMatches(env);
  if (!matches.length) return model;
  const clubForm = matches.map((m) => m.res).filter((x) => ['W', 'D', 'L'].includes(x)).slice(0, 5);
  const claimMap = new Map();
  if (env?.DB) {
    try {
      const ids = [...new Set(model.rsvps.map((r) => String(r.user_id ?? r.id ?? '')).filter(Boolean))];
      if (ids.length) {
        const rows = (await env.DB.prepare(`SELECT user_id, player FROM claims WHERE status = 'approved' AND user_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results ?? [];
        for (const c of rows) claimMap.set(String(c.user_id), String(c.player));
      }
    } catch { /* ignore */ }
  }
  const byKey = new Map();
  const byName = new Map();
  for (const m of matches) {
    if (!Array.isArray(m.ps)) continue;
    for (const p of m.ps) {
      const rt = typeof p.r === 'number' && p.r > 0 ? p.r : null;
      if (rt == null) continue;
      const k = String(p.k ?? '');
      const n = String(p.n ?? '').toLowerCase();
      if (k) { const a = byKey.get(k) ?? []; if (a.length < 15) { a.push(rt); byKey.set(k, a); } }
      if (n) { const a = byName.get(n) ?? []; if (a.length < 15) { a.push(rt); byName.set(n, a); } }
    }
  }
  const toDots = (arr) => arr.slice(0, 5).map((rt) => (rt >= 8.0 ? 'G' : rt >= 7.0 ? 'Y' : 'R'));
  const rsvps = model.rsvps.map((r) => {
    const uid = String(r.user_id ?? r.id ?? '');
    const ck = claimMap.get(uid);
    const nm = String(r.name ?? '').toLowerCase();
    const ratings = (ck && byKey.get(ck)) || byName.get(nm) || null;
    if (ratings && ratings.length) {
      const avg = Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10;
      return { ...r, avg, form: toDots(ratings) };
    }
    return { ...r, avg: null, form: clubForm };
  });
  const winForm = model.winForm ?? (clubForm.length ? Math.round((clubForm.filter((x) => x === 'W').length / clubForm.length) * 100) : null);
  return { ...model, rsvps, winForm };
}

// Renders any Pro Telemetry graphic via @resvg/resvg-wasm → R2 env.MEDIA (or KV fallback when R2 is off). Never throws.
export async function drawHostGraphic(env, kind, eventId, model, userIds = []) {
  try {
    const kv = env?.PHOENIX_KV ?? env?.NOREX_KV ?? null;
    if (!env?.MEDIA && !kv) return { error: 'MEDIA and KV bindings unavailable.' };
    const base = String(env.PUBLIC_URL || '').replace(/\/?$/, '');
    if (!base) return { error: 'PUBLIC_URL is not set.' };
    const ids = [...new Set(userIds.map(String))].slice(0, 24);
    const isSimple = kind === 'banner' || kind === 'crest';
    const [faceUrls, crest, enrichedModel] = await Promise.all([
      isSimple ? Promise.resolve(new Map()) : (ids.length ? facesOf(env, ids) : Promise.resolve(new Map())),
      isSimple ? crestData(env) : Promise.resolve(null),
      kind === 'rollcall' ? enrichRollCallForm(env, model) : Promise.resolve(model),
    ]);
    const hash = await sha(JSON.stringify(['v11', kind, enrichedModel, !!crest, ids.map((id) => faceUrls.get(id))]));
    const key = `ht/${eventId}-${kind}-${hash}.png`;
    if (env.MEDIA) {
      if (await env.MEDIA.head?.(key) ?? await env.MEDIA.get(key)) return { url: `${base}/media/${key}`, key, cached: true };
    } else if (await kv.get(`media:${key}`, 'arrayBuffer')) {
      return { url: `${base}/media/${key}`, key, cached: true };
    }
    const faces = isSimple ? new Map() : new Map((await Promise.all(ids.map(async (id) => [id, await faceData(faceUrls.get(id))]))).filter(([, d]) => d));
    const fullModel = { ...enrichedModel, crest };
    const svg = kind === 'crest' ? crestThumbSvg(crest) : kind === 'banner' ? headerBannerSvg(fullModel) : kind === 'rollcall' ? rollCallSvg(fullModel, faces) : lineupStageSvg(fullModel, faces);
    const { svgToPng } = await import('./svgpng.js');
    const png = await svgToPng(svg);
    if (!png || png.byteLength < 2000) return { error: 'Empty PNG returned.' };
    if (env.MEDIA) {
      await env.MEDIA.put(key, png, { httpMetadata: { contentType: 'image/png', cacheControl: 'public, max-age=31536000, immutable' } });
      env.MEDIA.list?.({ prefix: `ht/${eventId}-${kind}-`, limit: 40 }).then((l) => l.objects.filter((o) => o.key !== key).forEach((o) => env.MEDIA.delete(o.key).catch(() => {}))).catch(() => {});
    } else {
      await kv.put(`media:${key}`, png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength), { expirationTtl: 30 * 86400 });
    }
    return { url: `${base}/media/${key}`, key, cached: false };
  } catch (err) {
    console.log('drawHostGraphic failed:', err?.message ?? err);
    return { error: String(err?.message ?? err).slice(0, 200) };
  }
}
