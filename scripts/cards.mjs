// Discord card templates (bot design system). Draws the pictures the bot attaches to stat and match messages – score card,
// field view, player card, leaderboard tables, club card, recent results – in the site's own look (tokens from
// next/static/style.css, Oswald + Inter bundled in scripts/cards/fonts). Runs after the site build:
//   node scripts/cards.mjs            reads site/api/*.json → site/cards/*.png + site/api/cards.json (what the bot reads)
//   node scripts/cards.mjs --html     also writes each card's HTML next to it (for tweaking templates in a browser)
// Cards are 1200 px wide: Discord shows them at ~550 px, so nothing in them is set smaller than ~24 px.
// File names carry a hash of what's drawn, so Discord never shows a stale cached picture after the numbers change.
import { CARD_COLS } from './lib/boxscore.mjs';
import { decodeEvents } from './lib/events.mjs';
import { summarize } from './lib/intel.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib.mjs';
import { BANNER_SPEC } from '../bot/banners.js';
import { HELP_POSTER_KEYS, HELP_ICON, helpPosterModel } from '../bot/help.js';
import { buildReview, loadHistory } from './lib/matchreview.mjs';
import { buildMatchPicture, fetchPlayerFaces } from './lib/matchpicture.mjs';
import { eventJobs, checkinBanner } from './cards-events.mjs'; // match-night pictures (line-up pitches, check-in banner)
import { playerBreakdown, trend } from './lib/playerinsight.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const TEMPLATE_VERSION = 21; // bump to redraw every card after a template change
// ONE format for every picture in a match post sequence (the match board, the field view, the review): same width, same height, same margins, same
// header. Discord scales a tall picture down to fit, so pictures of different heights come out at different widths and look misaligned; a fixed canvas
// keeps them identical in the post. Bump TEMPLATE_VERSION (and BANNER_V in bot/ui.js) with any change here.
export const POST = { W: 1200, H: 1700, PAD: 40, BOARD_W: 2400 }; // the board is two canvases wide, so in Discord it is as wide as the field view and the review side by side
const W = POST.W;
// The club's display name for card art, from config.siteTitle (this file stays dependency-free, so it reads config.json itself).
const SITE = (() => { try { return String(JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).siteTitle || '').trim() || 'Club'; } catch { return 'Club'; } })();
const COMPARE_PAIRS = 12; // busiest players whose every pairing gets a /compare picture (12 → 66 cards)

// ---------- shared look ----------
const font = (f) => fs.readFileSync(path.join(ROOT, 'scripts/cards/fonts', f)).toString('base64');
let FONTS = null;
const fontFaces = () => (FONTS ??= `@font-face{font-family:Oswald;font-weight:200 700;src:url(data:font/woff2;base64,${font('Oswald.woff2')}) format('woff2')}
@font-face{font-family:Inter;font-weight:100 900;src:url(data:font/woff2;base64,${font('Inter.woff2')}) format('woff2')}`);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BASE = `
:root{--ink:#0a0705;--p1:#111722;--p2:#171f2d;--p3:#1f2a3c;--line:rgba(255,255,255,.08);--line2:rgba(255,255,255,.14);--red:#e8651a;--red2:#ff8a3d;
--text:#eef2f9;--soft:#9ba7bd;--mute:#6c7890;--g1:#fff1c2;--g2:#efcf7a;--g3:#c9993a;--g4:#8a6a1c;--gold:linear-gradient(135deg,var(--g1),var(--g2) 40%,var(--g3) 75%,var(--g4));
--win:#4be08a;--winbg:#12331f;--draw:#efcf7a;--drawbg:#332b12;--loss:#ff7d72;--lossbg:#3a1613}
*{box-sizing:border-box;margin:0}
html,body{background:var(--ink);color:var(--text);font:500 26px/1.35 Inter,sans-serif;-webkit-font-smoothing:antialiased}
body{width:${W}px;position:relative;overflow:hidden;isolation:isolate}
body:before{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(900px 420px at 80% -10%,rgba(232,101,26,.32),transparent 65%),radial-gradient(700px 400px at 0% 110%,rgba(232,101,26,.12),transparent 60%),linear-gradient(180deg,#140c07,#070403)}
.osw{font-family:Oswald,sans-serif;text-transform:uppercase;letter-spacing:.03em}
.eyebrow{font:700 20px Inter;letter-spacing:.3em;text-transform:uppercase;color:#ffb27a}
.gold{background:var(--gold);-webkit-background-clip:text;background-clip:text;color:transparent}
.brand{position:absolute;right:34px;bottom:24px;font:600 17px Inter;letter-spacing:.32em;text-transform:uppercase;color:rgba(255,255,255,.32)}
.tag{display:inline-block;font:800 21px Inter;letter-spacing:.2em;padding:5px 18px;margin-right:14px;border-radius:999px;border:2px solid var(--red2);color:#fff;background:rgba(255,255,255,.06);vertical-align:1px}.tag.hot{background:var(--gold);color:#2d1f06;border-color:var(--g1);box-shadow:0 0 28px rgba(239,207,122,.6)}
.pill{display:inline-block;font:800 24px Inter;letter-spacing:.12em;padding:6px 18px;border-radius:999px;border:2px solid}
.pill.W{background:var(--winbg);border-color:#1d6b3d;color:var(--win)}.pill.D{background:var(--drawbg);border-color:#6d5a1f;color:var(--draw)}.pill.L{background:var(--lossbg);border-color:#7a2a24;color:var(--loss)}
.chip{display:inline-block;font:600 20px Oswald;letter-spacing:.08em;color:var(--g2);background:var(--p3);border:1px solid var(--line2);border-radius:8px;padding:2px 10px;vertical-align:4px}
.tile{background:linear-gradient(180deg,#111827,#0a0e15);border:1px solid var(--line);border-radius:18px;padding:22px 24px 20px 30px;position:relative;overflow:hidden}
.tile:before{content:"";position:absolute;left:0;top:0;bottom:0;width:6px;background:var(--red)}.tile.g:before{background:var(--gold)}
.tile b{display:block;font:700 78px/1 Oswald;font-variant-numeric:tabular-nums}.tile.g b{background:var(--gold);-webkit-background-clip:text;background-clip:text;color:transparent}
.tile span{display:block;margin-top:10px;font:700 18px Inter;letter-spacing:.22em;text-transform:uppercase;color:var(--soft)}
`;
export const page = (css, body) => `<!doctype html><html><head><meta charset="utf-8"><style>${fontFaces()}${BASE}${css}</style></head><body>${body}</body></html>`;
// A picture of the match post sequence: the fixed canvas, the Phoenix top bar and the shared header/section/meter styles.
const POST_CSS = `body{min-height:${POST.H}px;display:flex;flex-direction:column;border-top:8px solid var(--red)}body>*{flex:none}body>.fill{flex:1 1 auto}
.ph{padding:26px ${POST.PAD}px 0}.ph .eyebrow{font-size:20px;display:block}
.mt2{display:grid;justify-items:center;gap:8px;width:100%}.mt2 b{font:700 44px/1 Oswald;color:#fff}.bar{display:block;width:250px;height:14px;border-radius:5px;background:rgba(255,255,255,.1);overflow:hidden}.bar u{display:block;height:100%;border-radius:5px}.mt2.tr{width:auto}.mt2.tr .bar{width:120px}`;
export const postPage = (css, body) => page(POST_CSS + css, body);
const SHIELD = (fill, stroke, letter) => `<svg viewBox="0 0 40 46" width="100%" height="100%"><path d="M20 1 38 7v15c0 11-8 19-18 23C10 41 2 33 2 22V7z" fill="${fill}" stroke="${stroke}" stroke-width="2"/><text x="20" y="29" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="16" fill="#fff">${esc(letter)}</text></svg>`;
// a crest <img> that falls back to a drawn shield if the picture can't load
const crest = (src, name, size, home) => {
  const fb = SHIELD(home ? '#e8651a' : '#2a3446', home ? '#efcf7a' : '#9ba7bd', String(name || '?').trim()[0]?.toUpperCase() ?? '?').replace(/"/g, "'");
  return src
    ? `<span style="display:inline-block;width:${size}px;height:${size}px"><img src="${esc(src)}" width="${size}" height="${size}" style="object-fit:contain;filter:drop-shadow(0 14px 24px rgba(0,0,0,.6))" onerror="this.outerHTML=&quot;${fb.replace(/&/g, '&amp;')}&quot;"></span>`
    : `<span style="display:inline-block;width:${size}px;height:${size}px">${fb}</span>`;
};
const r1 = (v) => (+v || 0).toFixed(1);
const band = (r, motm) => (motm ? 'gold' : r >= 7 ? 'win' : r >= 6 ? 'draw' : 'loss');
const BAND = { gold: '#efcf7a', win: '#4be08a', draw: '#ff9f43', loss: '#ff7d72' }; // 6–6.9 is orange, so it never reads as MOTM gold
const RESULT = { W: 'Win', D: 'Draw', L: 'Loss' };
const POSLABEL = { goalkeeper: 'GK', defender: 'DEF', midfielder: 'MID', forward: 'FWD' };
const when = (ts) => new Date(ts * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// ---------- score card (top of every match message) ----------
export function scoreCard(m, club) {
  const scorers = (m.scorers ?? []).map((s) => `${esc(s.n)}${s.g > 1 ? ` ×${s.g}` : ''}`).join(' · ');
  return page(`
body{height:500px}
.top{position:absolute;left:0;right:0;top:34px;text-align:center}
.row{position:absolute;left:50px;right:50px;top:96px;display:grid;grid-template-columns:1fr 420px 1fr;align-items:center}
.side{display:grid;justify-items:center;gap:14px;text-align:center}
.side b{font:600 34px/1.1 Oswald;letter-spacing:.06em;text-transform:uppercase;max-width:330px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.score{text-align:center}.score b{display:block;font:700 190px/1 Oswald;letter-spacing:.01em;text-shadow:0 10px 50px rgba(232,101,26,.55)}
.foot{position:absolute;left:60px;right:60px;bottom:40px;display:flex;justify-content:center;gap:36px;font-size:24px;color:#cfd8e8;white-space:nowrap;overflow:hidden}
.foot i{font-style:normal;color:var(--soft);font-weight:700;letter-spacing:.16em;text-transform:uppercase;font-size:18px;margin-right:10px}`,
  `<div class="top eyebrow">${m.tag?.label ? `<span class="tag${m.tag.important ? ' hot' : ''}">${esc(m.tag.label)}</span>` : `${esc(club.name)} · `}${m.mode === 'rush' ? 'Rush' : { friendly: 'Friendly', playoff: 'Playoff' }[m.type] ?? 'League'} · ${esc(when(m.ts))}</div>
<div class="row">
  <div class="side">${crest(club.crest, club.name, 170, true)}<b>${esc(club.name.replace(/\s+FC$/i, ''))}</b></div>
  <div class="score"><b>${m.gf}–${m.ga}</b><span class="pill ${m.res}">${RESULT[m.res] ?? ''}</span></div>
  <div class="side">${crest(m.oppCrest, m.opp, 170, false)}<b>${esc(m.opp)}</b></div>
</div>
<div class="foot">${scorers ? `<span><i>Goals</i>${scorers}</span>` : '<span><i>Goals</i>none</span>'}${m.motm ? `<span><i>MOTM</i><span class="gold" style="font-weight:700">${esc(m.motm)}</span></span>` : ''}</div>`);
}

// ---------- field view (bottom of every match message) ----------
const GROUPS = [['goalkeeper', 7], ['defender', 27], ['midfielder', 52], ['forward', 79]];
const LAT = { 1: [.5], 2: [.33, .67], 3: [.2, .5, .8], 4: [.12, .37, .63, .88], 5: [.1, .3, .5, .7, .9] };
export function fieldSlots(ps) {
  const out = [];
  for (const [pos, x] of GROUPS) {
    const g = ps.filter((p) => (p.pos ?? 'midfielder') === pos);
    const lat = LAT[g.length] ?? g.map((_, j) => .08 + .84 * j / (g.length - 1));
    g.forEach((p, j) => out.push({ p, x: g.length > 5 ? x + (j % 2 ? 5 : -5) : x, y: 3 + 62 * lat[j] }));
  }
  return out;
}
export function fieldCard(m) {
  const ps = m.ps ?? [];
  const avg = ps.length ? ps.reduce((t, p) => t + (+p.r || 0), 0) / ps.length : 0;
  const stripes = Array.from({ length: 7 }, (_, k) => `<rect x="${7.5 + 15 * k}" width="7.5" height="68" fill="#17603a"/>`).join('');
  const markers = fieldSlots(ps).map(({ p, x, y }) => {
    const b = band(+p.r, p.mom), gold = b === 'gold';
    const name = String(p.n).length > 15 ? `${String(p.n).slice(0, 14)}…` : p.n;
    return `<g>${gold ? `<circle cx="${x}" cy="${y}" r="4.3" fill="url(#gd)"/>` : `<circle cx="${x}" cy="${y}" r="3.7" fill="#0b0f16" stroke="${BAND[b]}" stroke-width=".55"/>`}
<text x="${x}" y="${y + 1.05}" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="${gold ? 3.2 : 2.9}" fill="${gold ? '#2d1f06' : BAND[b]}">${r1(p.r)}</text>
<text x="${x}" y="${y + (gold ? 7 : 6.5)}" text-anchor="middle" font-family="Inter" font-weight="${gold ? 800 : 600}" font-size="2.15" fill="${gold ? '#fff1c2' : '#fff'}" stroke="#0b0f16" stroke-width=".55" paint-order="stroke">${esc(name)}</text></g>`;
  }).join('');
  return page('body{height:777px}svg{display:block}', `<svg viewBox="0 0 105 68" width="${W}" height="777">
<defs><linearGradient id="gd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1c2"/><stop offset=".45" stop-color="#efcf7a"/><stop offset="1" stop-color="#c9993a"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient></defs>
<rect width="105" height="68" fill="#14502e"/>${stripes}
<g fill="none" stroke="#ffffffb0" stroke-width=".3"><rect x="1" y="1" width="103" height="66"/><line x1="52.5" y1="1" x2="52.5" y2="67"/><circle cx="52.5" cy="34" r="9.15"/>
<rect x="1" y="13.84" width="16.5" height="40.32"/><rect x="1" y="24.84" width="5.5" height="18.32"/><rect x="87.5" y="13.84" width="16.5" height="40.32"/><rect x="98.5" y="24.84" width="5.5" height="18.32"/></g>
<rect width="105" height="68" fill="url(#vig)"/>
<text x="3" y="4.4" font-family="Inter" font-weight="800" font-size="1.75" letter-spacing=".45" fill="#ffffffb0">${esc(SITE).toUpperCase()} RATINGS · ${esc(m.opp).toUpperCase()}</text>
<text x="102" y="4.4" text-anchor="end" font-family="Inter" font-weight="800" font-size="1.75" letter-spacing=".45" fill="#ffffffb0">TEAM AVG ${r1(avg)}  ·  ATTACKING →</text>
${markers}</svg>`);
}

// ---------- player card (stat tiles + rating graph) ----------
export function ratingGraph(tr, { w = 1080, h = 270, avg = null } = {}) {
  const pts = (tr ?? []).slice(-10).map(Number).filter((r) => r > 0);
  if (pts.length < 2) return '';
  const lo = Math.min(5, Math.floor(Math.min(...pts))), hi = 10, L = 60, R = w - 40, T = 50, B = h - 30;
  const X = (i) => L + (R - L) * i / (pts.length - 1), Y = (r) => B - (B - T) * (r - lo) / (hi - lo);
  const line = pts.map((r, i) => `${X(i).toFixed(1)},${Y(r).toFixed(1)}`).join(' ');
  const best = pts.indexOf(Math.max(...pts)), last = pts.length - 1;
  const grid = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).map((v) => `<line x1="${L}" x2="${R}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,.07)"/><text x="${L - 14}" y="${Y(v) + 8}" text-anchor="end" font-family="Inter" font-weight="600" font-size="22" fill="#6c7890">${v}</text>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs><linearGradient id="ar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff8a3d" stop-opacity=".42"/><stop offset="1" stop-color="#ff8a3d" stop-opacity="0"/></linearGradient></defs>
${grid}${avg ? `<line x1="${L}" x2="${R}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="#efcf7a" stroke-width="2.5" stroke-dasharray="10 8" opacity=".8"/>` : ''}<path d="M${X(0)} ${B} L${line.replace(/ /g, ' L')} L${X(last)} ${B} Z" fill="url(#ar)"/>
<polyline points="${line}" fill="none" stroke="#ff8a3d" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
${pts.map((r, i) => `<circle cx="${X(i)}" cy="${Y(r)}" r="${i === last ? 11 : 6}" fill="${i === last ? '#efcf7a' : BAND[band(r)]}" stroke="#0b0f16" stroke-width="3"/>`).join('')}
<text x="${X(best)}" y="${Y(pts[best]) - 18}" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="26" fill="#efcf7a">${r1(pts[best])}</text>
${best !== last ? `<text x="${X(last)}" y="${Y(pts[last]) - 18}" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="26" fill="#fff">${r1(pts[last])}</text>` : ''}</svg>`;
}
// intel: the player's decoded event summary (scripts/lib/intel.mjs summarize: apps, perApp, rates) or null; squad: the same per-game averages for the whole squad.
// With intel the lower band holds the rating graph beside donuts and per-game bars (no extra rows of tiles); without it, the graph alone as before.
const PER_GAME = { interceptions: ['Interceptions', (x) => x.interceptions || 0], aer: ['Aerial duels', (x) => (x.aerialDuelsWonAttacking || 0) + (x.aerialDuelsWonDefending || 0)], won: ['Possession won', (x) => (x.possessionWonDefensiveThird || 0) + (x.possessionWonMiddleThird || 0) + (x.possessionWonAttackingThird || 0)], fwd: ['Forward passes', (x) => x.passesCompletedForward || 0] };
const tonePct = (v) => (v >= 75 ? '#4be08a' : v >= 55 ? '#ff9f43' : '#ff7d72');
export function playerCard(p, intel = null, squad = null) {
  const s = p.s ?? {}, tiles = [['Games', s.gp ?? 0], ['Goals', s.g ?? 0], ['Assists', s.a ?? 0], ['Rating', r1(s.r), 'g'], ['MOTM', s.m ?? 0]];
  const shown = Math.min(10, (p.tr ?? []).length), rates = intel?.rates;
  const wide = intel && rates && rates.passAccuracy != null;
  const graph = wide ? ratingGraph(p.tr, { w: 640, h: 300 }) : ratingGraph(p.tr);
  const avg = (fn) => (squad?.length ? squad.reduce((t, x) => t + fn(x), 0) / squad.length : 0);
  const per = (k) => { const [label, fn] = PER_GAME[k], v = fn(intel.perApp ?? {}), a = avg(fn), mx = Math.max(v, a * 1.6, 0.5); return `<div class="pb"><span>${label}</span><div class="bt"><i style="width:${Math.round((v / mx) * 100)}%"></i>${a ? `<u style="left:${Math.round((a / mx) * 100)}%"></u>` : ''}</div><b>${v.toFixed(1)}</b></div>`; };
  const gauge = (v, label) => (v == null ? '' : `<div class="pg">${ring(v / 100, tonePct(v), `${Math.round(v)}%`, 96, 24)}<span>${label}</span></div>`);
  const lower = wide
    ? `<div class="lw"><div><div class="g-h">Match rating · last ${shown}</div>${graph}</div><div class="rp"><div class="g-h">Intelligence · ${intel.apps} games</div><div class="pgs">${gauge(rates.passAccuracy, 'Pass accuracy')}${gauge(rates.tackleWinRate, 'Tackle win')}${gauge(rates.forwardPassShare, 'Forward passes')}${gauge(rates.positioning, 'In position')}</div><div class="g-h" style="margin-top:20px">Per game${squad?.length ? ' · squad tick' : ''}</div>${['interceptions', 'aer', 'won', 'fwd'].map(per).join('')}</div></div>`
    : (graph ? `<div class="g-h">Match rating · last ${shown}</div>${graph}` : '');
  return page(`${RING_CSS}
.wrap{padding:44px 60px 64px}
.head{display:flex;align-items:flex-end;justify-content:space-between;gap:30px}
.head h1{font:700 70px/1 Oswald;text-transform:uppercase;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:860px}
.ovr{text-align:right}.ovr b{display:block;font:700 92px/0.9 Oswald}.ovr span{font:700 18px Inter;letter-spacing:.3em;color:var(--soft)}
.tiles{display:grid;grid-template-columns:repeat(5,1fr);gap:16px;margin-top:30px}
.g-h{margin:34px 0 6px;font:700 19px Inter;letter-spacing:.26em;text-transform:uppercase;color:var(--soft)}
.lw{display:grid;grid-template-columns:640px 1fr;gap:40px}.pgs{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:6px}.pg{display:grid;justify-items:center;gap:8px}.pg span{font:700 15px Inter;letter-spacing:.12em;text-transform:uppercase;color:var(--soft);text-align:center}
.pb{display:grid;grid-template-columns:150px 1fr 54px;align-items:center;gap:10px;height:42px}.pb span{font:700 17px Inter;letter-spacing:.1em;text-transform:uppercase;color:var(--soft)}.pb b{font:700 26px Oswald;text-align:right}.bt{position:relative;height:12px;border-radius:6px;background:rgba(255,255,255,.1)}.bt i{position:absolute;left:0;top:0;bottom:0;border-radius:6px;background:#ff8a3d}.bt u{position:absolute;top:-5px;bottom:-5px;width:3px;background:var(--g2);border-radius:2px}`,
  `<div class="wrap">
<div class="eyebrow">${esc(p.sc ?? SITE)} · Player card</div>
<div class="head"><h1>${esc(p.n)} <span class="chip">${esc(p.pos ?? '')}</span></h1>${p.ovr ? `<div class="ovr"><b class="gold">${p.ovr}</b><span>OVR</span></div>` : ''}</div>
<div class="tiles">${tiles.map(([k, v, c]) => `<div class="tile ${c ?? ''}"><b>${esc(v)}</b><span>${k}</span></div>`).join('')}</div>
${lower}
</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- player match card (the "Show my match" button): one player's night against his own average ----------
// Rating and result up top, diverging bars (right = above his own average, left = below), the smart insights, and the rating trend with his average line.
const ICON = { check: '✓', team: '◆', flow: '→', goal: '★', shield: '▣', chip: 'i' };
export function playerMatchCard(m, line, p, club) {
  const bd = playerBreakdown(line, p, m), tr = trend(p), b = band(+line.r, line.mom), s = p?.s?.gp >= 3 ? p.s : null;
  const d = s?.r ? +line.r - s.r : null;
  const rows = bd.rows.filter((r) => r.id !== 'rating'); // every stat, same order, every game
  const diverge = (r) => { const w = Math.round(Math.min(1, Math.abs(r.dev) / 1.0) * 100); return `<div class="dv"><div class="half l">${r.dev < 0 && r.tone === 'bad' ? `<i class="bad" style="width:${w}%"></i>` : ''}</div><div class="half r">${r.dev > 0 && r.tone === 'good' ? `<i class="good" style="width:${w}%"></i>` : ''}</div></div>`; };
  const facts = [line.g ? `${line.g} goal${line.g > 1 ? 's' : ''}` : '', line.a ? `${line.a} assist${line.a > 1 ? 's' : ''}` : '', line.pa ? `${line.pm}/${line.pa} passes` : '', line.ta ? `${line.tm}/${line.ta} tackles` : '', line.sh ? `${line.sh} shot${line.sh > 1 ? 's' : ''}` : ''].filter(Boolean).join('  ·  ');
  const ins = bd.insights.map((i) => `<div class="in ${i.icon}"><span class="ic">${ICON[i.icon] ?? '◆'}</span><div><b>${esc(i.lead)}</b><p>${esc(i.text)}</p>${i.aim ? `<em>${esc(i.aim)}</em>` : ''}</div></div>`).join('');
  const t = tr ? `<div class="g-h">Rating trend · last ${tr.points.length} games vs your average ${r1(tr.avg)}</div>${ratingGraph(tr.points, { w: 1080, h: 250, avg: tr.avg })}<div class="tn ${tr.delta >= 0.1 ? 'up' : tr.delta <= -0.1 ? 'dn' : ''}">${tr.delta >= 0.1 ? `Improving: your last 5 average ${r1(tr.last5)}, ${tr.delta.toFixed(1)} above your season average.` : tr.delta <= -0.1 ? `Dipping: your last 5 average ${r1(tr.last5)}, ${Math.abs(tr.delta).toFixed(1)} below your season average.` : `Steady: your last 5 average ${r1(tr.last5)}, level with your season average.`}</div>` : '';
  return page(`${RING_CSS}
.wrap{padding:40px 56px 70px}
.hd{display:flex;align-items:center;justify-content:space-between;gap:24px}
.hd h1{font:700 64px/1 Oswald;text-transform:uppercase;letter-spacing:.02em;margin-top:6px}
.rt{display:flex;align-items:center;gap:26px;margin-top:22px}.rt .big{font:700 120px/0.9 Oswald}.rt .sub{display:grid;gap:8px}
.rt .sub b{font:700 26px Inter;letter-spacing:.04em}.rt .sub span{font:600 22px Inter;color:var(--soft)}
.dl{display:inline-block;padding:6px 16px;border-radius:999px;font:700 22px Inter}.dl.up{background:rgba(75,224,138,.16);color:#4be08a}.dl.dn{background:rgba(255,125,114,.16);color:#ff7d72}.dl.ev{background:rgba(255,255,255,.08);color:var(--soft)}
.g-h{margin:30px 0 8px;font:700 19px Inter;letter-spacing:.26em;text-transform:uppercase;color:var(--soft)}
.lg{display:flex;justify-content:space-between;font:700 16px Inter;letter-spacing:.14em;text-transform:uppercase;color:var(--mute);margin:0 0 6px 300px}
.rw{display:grid;grid-template-columns:290px 1fr 250px;align-items:center;gap:14px;height:42px}
.rw .lb{font:700 20px Inter;letter-spacing:.08em;text-transform:uppercase;color:var(--soft);white-space:nowrap}
.rw .vl{font:700 30px Oswald;text-align:right}.rw .vl small{font:600 18px Inter;color:var(--soft);margin-left:8px}
.dv{position:relative;display:grid;grid-template-columns:1fr 1fr;height:16px}.dv:before{content:"";position:absolute;left:50%;top:-9px;bottom:-9px;width:3px;background:var(--g2);border-radius:2px}
.half{display:flex;background:rgba(255,255,255,.06)}.half.l{justify-content:flex-end;border-radius:8px 0 0 8px}.half.r{border-radius:0 8px 8px 0}
.half i{display:block;height:100%}.half i.good{background:#4be08a;border-radius:0 8px 8px 0}.half i.bad{background:#ff7d72;border-radius:8px 0 0 8px}
.in{display:grid;grid-template-columns:48px 1fr;gap:16px;padding:16px 0;border-top:1px solid var(--line)}
.in .ic{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font:700 22px Inter;background:rgba(232,101,26,.18);color:#ff8a3d}
.in.check .ic,.in.goal .ic{background:rgba(75,224,138,.16);color:#4be08a}.in.shield .ic,.in.flow .ic{background:rgba(255,159,67,.16);color:#ff9f43}
.in b{display:block;font:700 26px/1.25 Inter}.in p{margin:6px 0 0;font:500 22px/1.4 Inter;color:var(--soft)}.in em{display:block;margin-top:6px;font:700 20px Inter;color:#efcf7a;font-style:normal}
.tn{margin-top:10px;font:700 24px Inter}.tn.up{color:#4be08a}.tn.dn{color:#ff7d72}`,
  `<div class="wrap"><div class="hd"><div><div class="eyebrow">${esc(club?.name ?? SITE)} · Your match</div><h1>${esc(line.n ?? p?.n ?? 'Player')} <span class="chip">${esc(POSLABEL[String(line.pos ?? p?.pos ?? '').toLowerCase()] ?? line.pos ?? '')}</span></h1></div>${crest(club?.crest, club?.name ?? SITE, 130, true)}</div>
<div class="rt"><div class="big" style="color:${BAND[b]}">${r1(line.r)}</div><div class="sub"><b>${line.mom ? '★ Man of the match' : 'Match rating'}</b>${d != null ? `<span class="dl ${d >= 0.1 ? 'up' : d <= -0.1 ? 'dn' : 'ev'}">${d >= 0.1 ? '▲' : d <= -0.1 ? '▼' : '='} ${Math.abs(d).toFixed(1)} vs your average ${r1(s.r)}</span>` : '<span>Not enough games for an average yet</span>'}<span>${esc(`${RESULT[m.res] ?? ''} ${m.gf}–${m.ga} vs ${m.opp}`)}</span><span>${esc(facts || 'No goals, passes or tackles recorded')}</span></div></div>
${rows.length ? `<div class="g-h">Every stat · this match against your own average</div><div class="lg"><span>◀ below your average</span><span>above your average ▶</span></div>${rows.map((r) => `<div class="rw"><span class="lb">${esc(r.label)}</span>${diverge(r)}<span class="vl" style="color:${r.tone === 'good' ? '#4be08a' : r.tone === 'bad' ? '#ff7d72' : r.tone === 'na' ? '#6c7890' : '#cfd8e8'}">${esc(r.text)}<small>${r.tone === 'na' ? 'not sent' : r.avg == null ? 'no avg yet' : `avg ${esc(r.avgText)}`}</small></span></div>`).join('')}` : ''}
<div class="g-h">What it means · and what to do</div>${ins}
${t}
</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- box score (the "Box score" button on a match message) ----------
// Our side only: the match data carries every player's line for us but nothing for the other team beyond the score.
const pc = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
// ONE table: EA's own columns, then (only when a player carries event counters) the Deeper stats columns in the same rows, under a gold header.
export function boxScoreCard(m, club) {
  const ps = [...(m.ps ?? [])].sort((a, b) => (+b.r || 0) - (+a.r || 0)).slice(0, 11);
  const sum = (f) => (m.ps ?? []).reduce((t, p) => t + (+p[f] || 0), 0);
  const evc = (m.ps ?? []).some((p) => p.ev) ? CARD_COLS : [];
  const W = evc.length ? 1500 : 1200;
  const cols = `minmax(0,1fr) ${evc.length ? '74px 44px 44px 80px 100px 78px' : '110px 70px 70px 120px 160px 120px'}${evc.map(() => ' 76px').join('')}`;
  const evCell = (p, k) => `<span class="v ev">${p.ev?.[k] ?? '–'}${k === 'pos' && p.ev?.[k] != null ? '%' : ''}</span>`;
  const have = (m.ps ?? []).filter((p) => p.ev);
  const evTot = (k) => (!have.length ? '<span>–</span>' : k === 'pos' ? `<span>${Math.round(have.reduce((t, p) => t + (p.ev.pos || 0), 0) / have.length)}%</span>` : `<span>${have.reduce((t, p) => t + (p.ev[k] || 0), 0)}</span>`);
  const rows = ps.map((p) => {
    const b = band(+p.r, p.mom);
    return `<div class="r${p.mom ? ' top' : ''}"><span class="n">${esc(p.n)}${p.pos ? ` <i>${esc(String(p.pos).slice(0, 3).toUpperCase())}</i>` : ''}</span>
<span class="v big" style="color:${BAND[b]}">${r1(p.r)}</span><span class="v">${p.g ?? 0}</span><span class="v">${p.a ?? 0}</span><span class="v">${pc(p.pm, p.pa)}</span><span class="v">${p.tm ?? 0}/${p.ta ?? 0}</span><span class="v">${p.sh ?? 0}</span>${evc.map(([k]) => evCell(p, k)).join('')}</div>`;
  }).join('');
  return page(`
body{width:${W}px}
.wrap{padding:44px 60px 70px}
.head{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:22px}
.head h1{font:700 64px/1 Oswald;text-transform:uppercase;letter-spacing:.02em}
.head .res{text-align:right}
.grp{display:grid;grid-template-columns:${cols};column-gap:10px;padding:0 14px;height:30px;align-items:end}.grp span{grid-column:8 / -1;font:700 16px Inter;letter-spacing:.3em;text-transform:uppercase;color:var(--g2);text-align:center;border-bottom:2px solid rgba(239,207,122,.45);padding-bottom:5px}
.h{display:grid;grid-template-columns:${cols};column-gap:10px;padding:8px 14px 12px;font:700 19px Inter;letter-spacing:${evc.length ? '.14em' : '.2em'};text-transform:uppercase;color:var(--mute);border-bottom:1px solid var(--line)}
.r{display:grid;grid-template-columns:${cols};align-items:center;column-gap:10px;padding:13px 14px;margin-top:8px;border-radius:12px;background:linear-gradient(90deg,rgba(255,255,255,.04),transparent)}
.r.top{background:linear-gradient(90deg,rgba(239,207,122,.14),transparent 75%)}
.n{font:600 ${evc.length ? 28 : 30}px Inter;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.n i{font:600 19px Oswald;font-style:normal;letter-spacing:.08em;color:var(--g2);background:var(--p3);border-radius:6px;padding:1px 8px;margin-left:8px;vertical-align:3px}
.v{text-align:right;font:600 30px Oswald;font-variant-numeric:tabular-nums;color:#cfd8e8}.v.ev{color:var(--g2);font-size:28px}.v.big{font-size:38px}
.h span:nth-child(n+2){text-align:right}
.tot{margin-top:18px;padding:16px 14px 0;border-top:1px solid var(--line);display:grid;grid-template-columns:${cols};column-gap:10px;font:700 24px Oswald;color:var(--soft);text-transform:uppercase;letter-spacing:.06em}
.tot span:nth-child(n+2){text-align:right;color:var(--text)}
.note{margin-top:22px;font:500 20px Inter;color:var(--soft)}`,
  `<div class="wrap">
<div class="eyebrow">${esc(club.name)} · Box score</div>
<div class="head"><h1>${esc(club.name.replace(/\s+FC$/i, ''))} ${m.gf}–${m.ga} ${esc(m.opp)}</h1><div class="res"><span class="pill ${m.res}">${RESULT[m.res] ?? ''}</span></div></div>
${evc.length ? '<div class="grp"><span>Deeper stats</span></div>' : ''}
<div class="h"><span>Player</span><span>RTG</span><span>G</span><span>A</span><span>Pass</span><span>Tackles</span><span>Shots</span>${evc.map(([, h]) => `<span>${h}</span>`).join('')}</div>
${rows}
<div class="tot"><span>Team</span><span>${r1((m.ps ?? []).length ? sum('r') / m.ps.length : 0)}</span><span>${sum('g')}</span><span>${sum('a')}</span><span>${pc(sum('pm'), sum('pa'))}</span><span>${sum('tm')}/${sum('ta')}</span><span>${sum('sh')}</span>${evc.map(([k]) => evTot(k)).join('')}</div>
${evc.length ? `<div class="note">Deeper columns come from EA's event counters for ${have.length} of ${(m.ps ?? []).length} players; they are a breakdown, EA's own columns stay the totals. SoT = shots on target, Fwd = forward passes, Fouls = fouls conceded, Pos% = in position.</div>` : '<div class="note">The deeper columns (SoT, Fwd, Int, Won, Lost, Aer, Fouls, Pos%) appear for league and playoff games: EA sends no event counters for friendlies.</div>'}
</div><div class="brand">${esc(SITE)}</div>`);
}


// ---------- session recap picture: one row per match with both crests, the score, who scored and the man of the match (no stats) ----------
export function sessionPicture(recap, club) {
  const pill = (r) => `<span class="pill ${r}" style="text-align:center;font-size:20px;padding:4px 14px">${{ W: 'WIN', D: 'DRAW', L: 'LOSS' }[r] ?? ''}</span>`;
  const rows = recap.matches.map((m) => `<div class="row"><span>${pill(m.res)}</span>${crest(club?.crest, club?.name ?? SITE, 60, true)}<span class="sc">${m.gf}–${m.ga}</span>${crest(m.oppCrest, m.opp, 60, false)}<span class="opp"><b>${esc(m.opp)}</b><small>${(m.scorers ?? []).length ? m.scorers.map((x) => `${esc(x.n)}${x.g > 1 ? ` ×${x.g}` : ''}`).join(', ') : 'no scorers'}</small></span><span class="md">${esc(m.mode)}${m.motm ? `<em>★ ${esc(m.motm)}</em>` : ''}</span></div>`).join('');
  return page(`.wrap{padding:44px 50px 64px}h1{font:700 56px/1.05 Oswald;text-transform:uppercase;margin:8px 0 18px}
.row{display:grid;grid-template-columns:120px 60px 130px 60px minmax(0,1fr) 230px;align-items:center;gap:16px;height:96px;border-bottom:1px solid var(--line)}
.sc{font:700 48px Oswald;text-align:center}.opp{min-width:0}.opp b{display:block;font-size:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.opp small{display:block;color:var(--soft);font-size:21px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.md em{display:block;font:600 21px Inter;letter-spacing:0;text-transform:none;color:var(--g2);font-style:normal;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.md{text-align:right;color:var(--mute);font:700 19px Inter;letter-spacing:.14em;text-transform:uppercase}`,
  `<div class="wrap"><div class="eyebrow">${esc(club?.name ?? SITE)} · Session recap</div><h1>${recap.w} won, ${recap.d} drawn, ${recap.l} lost</h1>${rows}</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- compare (bar chart for /compare) ----------
export const COMPARE_ROWS = (a, b) => [['OVR', a.ovr, b.ovr], ['Games', a.s?.gp, b.s?.gp], ['Goals', a.s?.g, b.s?.g], ['Assists', a.s?.a, b.s?.a], ['Rating', a.s?.r, b.s?.r, 1], ['MOTM', a.s?.m, b.s?.m], ['Pass %', a.s?.p, b.s?.p], ['Tackle %', a.s?.t, b.s?.t], ['Win %', a.s?.w, b.s?.w],
  // from the event counters, only when both players (or one) have them: per game, and the share of the time in position
  ['Interceptions / game', a.i?.pg.int, b.i?.pg.int, 1], ['Aerials / game', a.i?.pg.aer, b.i?.pg.aer, 1], ['Poss. won / game', a.i?.pg.won, b.i?.pg.won, 1], ['In position %', a.i?.r.pos, b.i?.r.pos]];
export function compareCard(a, b, club = null) {
  const rows = COMPARE_ROWS(a, b).filter(([, x, y]) => (+x || 0) + (+y || 0) > 0).map(([k, x, y, dec = 0]) => {
    const hi = Math.max(+x || 0, +y || 0) || 1, xa = +x || 0, ya = +y || 0;
    const side = (v, win, left) => `<div class="bar ${left ? 'l' : 'r'}"><i class="${win ? 'w' : ''}" style="width:${Math.max(3, Math.round((v / hi) * 100))}%"></i></div>`;
    return `<div class="row"><b class="${xa > ya ? 'gold' : ''}">${xa.toFixed(dec)}</b>${side(xa, xa > ya, true)}<span>${esc(k)}</span>${side(ya, ya > xa, false)}<b class="${ya > xa ? 'gold' : ''}">${ya.toFixed(dec)}</b></div>`;
  }).join('');
  return page(`
.wrap{padding:44px 60px 70px}
.head{display:flex;align-items:center;justify-content:space-between;gap:30px;margin-bottom:10px}
.head h1{font:700 64px/1 Oswald;text-transform:uppercase;letter-spacing:.02em;margin-top:6px}
.names{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:26px;padding-top:22px;border-top:2px solid var(--line)}
.names div:last-child{text-align:right}
.names h2{font:700 56px/1 Oswald;text-transform:uppercase;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.names small{display:block;margin-top:6px;font:700 20px Inter;letter-spacing:.24em;color:var(--soft);text-transform:uppercase}
.row{display:grid;grid-template-columns:100px 1fr 260px 1fr 100px;align-items:center;column-gap:14px;padding:12px 0;border-bottom:1px solid var(--line)}
.row b{font:700 44px Oswald;font-variant-numeric:tabular-nums}.row b:first-child{text-align:right}
.row span{text-align:center;font:700 19px Inter;letter-spacing:.14em;text-transform:uppercase;color:var(--soft)}
.bar{height:20px;border-radius:10px;background:rgba(255,255,255,.07);display:flex}.bar.l{justify-content:flex-end}
.bar i{display:block;height:100%;border-radius:10px;background:#3a4a66}.bar i.w{background:linear-gradient(90deg,var(--red),#ff8a3c)}`,
  `<div class="wrap"><div class="head"><div><div class="eyebrow">${esc(a.sc ?? SITE)} · Compare</div><h1>Player comparison</h1></div>${crest(club?.crest, club?.name ?? SITE, 130, true)}</div>
${rows || '<div class="row"><span style="grid-column:1/-1">No stats to compare yet</span></div>'}
<div class="names"><div><h2>${esc(a.n)}</h2><small>${esc(a.pos ?? '')}</small></div><div><h2>${esc(b.n)}</h2><small>${esc(b.pos ?? '')}</small></div></div>
</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- leaderboard table ----------
export const TOP_STATS = {
  goals: ['Top scorers', (p) => p.s.g], assists: ['Most assists', (p) => p.s.a], ga: ['Goals + assists', (p) => p.s.g + p.s.a],
  rating: ['Best average rating', (p) => (p.s.gp >= 3 ? p.s.r : 0), 1], motm: ['Most man of the match', (p) => p.s.m], games: ['Most appearances', (p) => p.s.gp],
  // from EA's event counters (players.json `i`, league and playoff games only): at least 3 games with counters, per game
  interceptions: ['Interceptions per game', (p) => (p.i?.n >= 3 ? p.i.pg.int : 0), 1], won: ['Possession won per game', (p) => (p.i?.n >= 3 ? p.i.pg.won : 0), 1],
  aerials: ['Aerial duels won per game', (p) => (p.i?.n >= 3 ? p.i.pg.aer : 0), 1], positioning: ['Best positioning (in position %)', (p) => (p.i?.n >= 3 ? p.i.r.pos ?? 0 : 0)],
};
export function topRows(players, stat) {
  const [, f] = TOP_STATS[stat] ?? TOP_STATS.goals;
  return players.filter((p) => p.home && p.s && p.src === 'club').map((p) => [p, f(p)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
}
const COLS = [['GP', (p) => p.s.gp, 'games'], ['G', (p) => p.s.g, 'goals'], ['A', (p) => p.s.a, 'assists'], ['RTG', (p) => r1(p.s.r), 'rating'], ['MOTM', (p) => p.s.m, 'motm']];
export function tableCard(players, stat, club) {
  const [title, , dec = 0] = TOP_STATS[stat] ?? TOP_STATS.goals;
  const rows = topRows(players, stat), max = rows[0]?.[1] || 1;
  const hot = stat === 'ga' ? ['goals', 'assists'] : [stat];
  return page(`
.wrap{padding:42px 50px 70px}
h1{font:700 56px/1.05 Oswald;text-transform:uppercase;margin:8px 0 24px}
.r{display:grid;grid-template-columns:70px minmax(0,1fr) 92px 92px 92px 104px 104px 140px;align-items:center;column-gap:10px;position:relative}
.hd{font:700 17px Inter;letter-spacing:.2em;color:var(--mute);padding:0 0 12px;border-bottom:1px solid var(--line);text-transform:uppercase}
.row{height:76px;border-radius:12px;margin-top:8px;background:linear-gradient(90deg,rgba(255,255,255,.035),transparent);overflow:hidden}
.row.first{background:linear-gradient(90deg,rgba(239,207,122,.14),transparent 75%)}
.n{text-align:right;font:600 32px Oswald;font-variant-numeric:tabular-nums;color:#cfd8e8}.n.hot{color:#fff;font-size:38px}
.row.first .n.hot{background:var(--gold);-webkit-background-clip:text;background-clip:text;color:transparent}
.val{text-align:right;font:700 44px Oswald;font-variant-numeric:tabular-nums}
.rk{justify-self:center;width:46px;height:46px;border-radius:12px;display:grid;place-items:center;font:700 26px Oswald;background:var(--p3);color:var(--soft)}
.rk.k1{background:var(--gold);color:#2d1f06}.rk.k2{background:#2a3446;color:#e4ebf7}.rk.k3{background:var(--red);color:#fff}
.nm{font-weight:700;font-size:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:8px}
.meter{position:absolute;left:80px;bottom:0;height:4px;border-radius:3px;background:linear-gradient(90deg,var(--red),#ff8a3c)}.row.first .meter{background:var(--gold)}
.lh{display:flex;align-items:center;justify-content:space-between;gap:30px}.lh h1{margin-bottom:0}.lh+.r{margin-top:18px}
.empty{padding:60px 0;color:var(--soft);font-size:30px}`,
  `<div class="wrap"><div class="lh"><div><div class="eyebrow">${esc(club.name)} · Leaderboard</div><h1>${esc(title)}</h1></div>${crest(club.crest, club.name, 120, true)}</div>
<div class="r hd"><span></span><span style="padding-left:8px">Player</span>${COLS.map(([k, , id]) => `<span class="n" style="font:inherit;color:${hot.includes(id) ? '#f08f87' : 'inherit'}">${k}</span>`).join('')}<span class="n" style="font:inherit">${stat === 'ga' ? 'G+A' : 'Total'}</span></div>
${rows.length ? rows.map(([p, v], i) => `<div class="r row ${i ? '' : 'first'}"><span class="rk ${i < 3 ? `k${i + 1}` : ''}">${i + 1}</span><span class="nm">${esc(p.n)} <span class="chip">${esc(p.pos ?? '')}</span></span>${COLS.map(([, f, id]) => `<span class="n ${hot.includes(id) ? 'hot' : ''}">${esc(f(p))}</span>`).join('')}<span class="val ${i ? '' : 'gold'}">${(+v).toFixed(dec)}</span><span class="meter" style="width:${Math.max(4, Math.round(900 * v / max))}px"></span></div>`).join('') : '<div class="empty">No games logged yet this season.</div>'}
</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- club card ----------
// The last league games from club.json ps rows: pass accuracy per game (newest last) and, where EA sent event counters, the in-position and
// possession-won shares over those games. null when no recent league game has a player line.
export function clubInsight(club, n = 10) {
  const games = (club.matches ?? []).filter((m) => m.type !== 'friendly' && m.type !== 'friendlyMatch' && m.ps?.length).slice(0, n).reverse();
  if (!games.length) return null;
  const by = games.map((m) => { const pm = m.ps.reduce((t, p) => t + (p.pm || 0), 0), pa = m.ps.reduce((t, p) => t + (p.pa || 0), 0); return { res: m.res, pass: pa ? Math.round((pm / pa) * 1000) / 10 : null }; });
  const ev = games.flatMap((m) => m.ps.filter((p) => p.ev).map((p) => p.ev));
  const mean = (a) => (a.length ? Math.round(a.reduce((t, x) => t + x, 0) / a.length) : null);
  const won = ev.reduce((t, e) => t + (e.won || 0), 0), lost = ev.reduce((t, e) => t + (e.lost || 0), 0), pos = ev.filter((e) => e.pos != null).map((e) => e.pos);
  const pAll = by.filter((g) => g.pass != null).map((g) => g.pass);
  return { games: by, passAvg: mean(pAll), inPosition: mean(pos), possWon: won + lost ? Math.round((won / (won + lost)) * 100) : null };
}
export function clubCard(club, insight = null) {
  const form = [...(club.form ?? [])].slice(0, 10).reverse(); // oldest → newest, left to right
  const gd = (club.gf ?? 0) - (club.ga ?? 0);
  const gauge = (v, label, c) => (v == null ? '' : `<div class="pg">${ring(v / 100, c, `${v}%`, 96, 24)}<span>${label}</span></div>`);
  const band = insight ? `<div class="an"><div><div class="g-h">Pass accuracy by game</div><div class="cbs">${insight.games.map((g) => `<div class="cb"><b>${g.pass ?? '–'}</b><div class="bc"><i style="height:${g.pass == null ? 0 : Math.max(6, Math.round(((g.pass - 50) / 50) * 100))}%;background:${g.res === 'W' ? '#4be08a' : g.res === 'L' ? '#ff7d72' : '#efcf7a'}"></i></div></div>`).join('')}</div></div><div><div class="g-h">Last ${insight.games.length} league games</div><div class="pgs">${gauge(insight.passAvg, 'Pass accuracy', '#4be08a')}${gauge(insight.inPosition, 'In position', '#efcf7a')}${gauge(insight.possWon, 'Possession won', '#ff8a3d')}</div></div></div>` : '';
  return page(`${RING_CSS}
.an{display:grid;grid-template-columns:1fr 430px;gap:44px;margin-top:34px;align-items:end}.an .g-h{font:700 18px Inter;letter-spacing:.26em;text-transform:uppercase;color:var(--soft);margin-bottom:10px}
.cbs{display:grid;grid-template-columns:repeat(10,1fr);gap:12px;height:150px}.cb{display:grid;grid-template-rows:auto 1fr;gap:6px;justify-items:center}.cb b{font:700 22px Oswald;color:#cfd8e8}.bc{display:flex;align-items:flex-end;width:100%;height:100%;border-radius:8px;background:rgba(255,255,255,.06)}.bc i{display:block;width:100%;border-radius:8px}
.pgs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.pg{display:grid;justify-items:center;gap:8px}.pg span{font:700 15px Inter;letter-spacing:.12em;text-transform:uppercase;color:var(--soft);text-align:center}
.wrap{padding:46px 60px 70px}
.head{display:grid;grid-template-columns:150px 1fr auto;gap:34px;align-items:center}
.head h1{font:700 68px/1 Oswald;text-transform:uppercase}
.div{text-align:right}.div b{display:block;font:700 88px/0.9 Oswald}.div span{font:700 18px Inter;letter-spacing:.3em;color:var(--soft)}
.tiles{display:grid;grid-template-columns:repeat(6,1fr);gap:14px;margin-top:34px}.tiles .tile{padding:22px 16px 20px 26px}.tiles .tile b{font-size:60px}.tiles .tile span{letter-spacing:.14em;font-size:16px;white-space:nowrap}
.tile.w b{color:var(--win)}.tile.d b{color:var(--draw)}.tile.l b{color:var(--loss)}
.form{margin-top:30px;display:flex;align-items:center;gap:12px}.form i{width:64px;height:64px;border-radius:14px;display:grid;place-items:center;font:700 30px Oswald;font-style:normal}
.form .W{background:var(--winbg);color:var(--win);box-shadow:inset 0 0 0 2px #1d6b3d}.form .D{background:var(--drawbg);color:var(--draw);box-shadow:inset 0 0 0 2px #6d5a1f}.form .L{background:var(--lossbg);color:var(--loss);box-shadow:inset 0 0 0 2px #7a2a24}
.form span{font:700 18px Inter;letter-spacing:.24em;color:var(--soft);margin-right:10px}`,
  `<div class="wrap"><div class="head">${crest(club.crest, club.name, 150, true)}<div><div class="eyebrow">Club record · this season</div><h1>${esc(club.name)}</h1></div>
<div class="div"><b class="gold">${esc(club.division ?? '–')}</b><span>DIVISION</span></div></div>
<div class="tiles"><div class="tile"><b>${club.gp ?? 0}</b><span>Played</span></div><div class="tile w"><b>${club.w ?? 0}</b><span>Won</span></div><div class="tile d"><b>${club.d ?? 0}</b><span>Drawn</span></div><div class="tile l"><b>${club.l ?? 0}</b><span>Lost</span></div>
<div class="tile"><b>${club.gf ?? 0}</b><span>Scored</span></div><div class="tile g"><b>${gd >= 0 ? '+' : ''}${gd}</b><span>Goal diff</span></div></div>
${form.length ? `<div class="form"><span>FORM</span>${form.map((r) => `<i class="${r}">${r}</i>`).join('')}<span style="margin-left:10px">→ NEWEST</span></div>` : ''}
${band}
</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- recent results ----------
// One card per count (1 to 10, see cardJobs) so the picture always shows exactly the number the command asked for, titled to match.
export const RESULT_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export function resultsCard(club, n = 8) {
  const ms = (club.matches ?? []).slice(0, n);
  return page(`
.wrap{padding:42px 50px 70px}
h1{font:700 56px/1.05 Oswald;text-transform:uppercase;margin:8px 0 22px}
.row{display:grid;grid-template-columns:110px 150px 70px minmax(0,1fr) 190px;align-items:center;gap:18px;height:84px;border-bottom:1px solid var(--line)}
.sc{font:700 46px Oswald;font-variant-numeric:tabular-nums;text-align:center}
.opp{min-width:0}.opp b{display:block;font-weight:700;font-size:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.opp small{display:block;color:var(--soft);font-size:21px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dt{text-align:right;color:var(--soft);font-size:22px}`,
  `<div class="wrap"><div class="eyebrow">${esc(club.name)} · Results</div><h1>${ms.length === 1 ? 'Last result' : `Last ${ms.length} results`}</h1>
${ms.map((m) => `<div class="row"><span class="pill ${m.res}" style="text-align:center">${RESULT[m.res]?.toUpperCase() ?? ''}</span><span class="sc">${m.gf}–${m.ga}</span>${crest(m.oppCrest, m.opp, 58, false)}
<span class="opp"><b>${esc(m.opp)}</b><small>${(m.scorers ?? []).length ? (m.scorers ?? []).map((s) => `${esc(s.n)}${s.g > 1 ? ` ×${s.g}` : ''}`).join(', ') : 'no scorers'}</small></span><span class="dt">${esc(when(m.ts))}</span></div>`).join('')}
</div><div class="brand">${esc(SITE)}</div>`);
}

// ---------- match review (message 2 of a result): one picture, one plain pattern for every row ----------
// Neutral palette: white headings, icon tiles, rows that all follow the same shape. Colour only on small status marks – gold stays for
// special callouts (man of the match), so nothing here uses it. Model comes from scripts/lib/matchreview.mjs.
const RV = (d) => (c = '#fff', s = 26) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}">${d.replaceAll('$', c)}</svg>`;
export const REVIEW_ICON = {
  team: RV('<circle cx="8" cy="8" r="3.2" fill="$"/><circle cx="17" cy="9" r="2.6" fill="$" opacity=".7"/><path d="M2 20c0-4 3-6 6-6s6 2 6 6zM14 20c0-3 2-5 4.5-5S23 17 23 20z" fill="$"/>'),
  glove: RV('<path d="M7 21v-6.5L4.6 11a1.6 1.6 0 0 1 2.5-2L9 11V4.6a1.4 1.4 0 0 1 2.8 0V10h.4V3.6a1.4 1.4 0 0 1 2.8 0V10h.4V4.8a1.4 1.4 0 0 1 2.8 0V15c0 3-2 6-5 6z" fill="none" stroke="$" stroke-width="1.8" stroke-linejoin="round"/>'),
  shield: RV('<path d="M12 2.5l8 2.8v6.2c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V5.3z" fill="none" stroke="$" stroke-width="2" stroke-linejoin="round"/><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="$" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
  flow: RV('<path d="M4 8h13M13 4l4 4-4 4M20 16H7M11 12l-4 4 4 4" fill="none" stroke="$" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
  goal: RV('<circle cx="12" cy="12" r="10" fill="none" stroke="$" stroke-width="2"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z" fill="$"/>'),
  assist: RV('<circle cx="12" cy="12" r="9" fill="none" stroke="$" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="$" stroke-width="2"/><circle cx="12" cy="12" r="1.5" fill="$"/>'),
  chip: RV('<rect x="6" y="6" width="12" height="12" rx="2.5" fill="none" stroke="$" stroke-width="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" stroke="$" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="$"/>'),
  check: RV('<path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="$" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  swap: RV('<path d="M4 9h14M14 5l4 4-4 4M20 16H6M10 12l-4 4 4 4" fill="none" stroke="$" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
  me: RV('<circle cx="12" cy="8" r="4" fill="$"/><path d="M4 21c0-5 4-8 8-8s8 3 8 8z" fill="$"/>'),
};
const rvIcon = (k, c, s) => (REVIEW_ICON[k] ?? REVIEW_ICON.team)(c, s);
function shapeDiagram(model, w = 600, h = 250) {
  const cols = [['GK', 0.1], ['DEF', 0.33], ['MID', 0.58], ['FWD', 0.84]], rad = 20;
  const LATS = { 1: [.5], 2: [.34, .66], 5: [.09, .29, .5, .71, .91] };
  let out = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="22" fill="#10301f"/><rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="20" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="2"/><line x1="${w / 2}" y1="6" x2="${w / 2}" y2="${h - 6}" stroke="rgba(255,255,255,.16)" stroke-width="2"/><circle cx="${w / 2}" cy="${h / 2}" r="${h * 0.16}" fill="none" stroke="rgba(255,255,255,.16)" stroke-width="2"/>`;
  for (const [g, fx] of cols) {
    const ps = model.shape.players.filter((p) => p.g === g).sort((a, b) => b.r - a.r);
    const lat = LATS[ps.length] ?? ps.map((_, j) => .1 + .8 * j / Math.max(1, ps.length - 1));
    ps.forEach((_, j) => { const x = w * fx + (ps.length >= 5 ? (j % 2 ? 0.032 : -0.032) * w : 0), y = h * (0.12 + 0.76 * lat[j]); out += `<rect x="${x - rad}" y="${y - rad}" width="${rad * 2}" height="${rad * 2}" rx="7" fill="#0b0f16" stroke="#9fb0cf" stroke-width="3.5"/>`; });
    out += `<text x="${w * fx}" y="${h - 10}" text-anchor="middle" font-family="Inter" font-weight="800" font-size="19" letter-spacing="3" fill="rgba(255,255,255,.7)">${g} ${ps.length}</text>`;
  }
  if (model.shape.ai > 0) out += `<rect x="${w * 0.955 - 25}" y="${h * 0.5 - 25}" width="50" height="50" rx="9" fill="none" stroke="#9fb0cf" stroke-width="3" stroke-dasharray="7 6"/><text x="${w * 0.955}" y="${h * 0.5 + 8}" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="22" fill="#9fb0cf">AI</text>`;
  return `${out}</svg>`;
}
export function reviewCard(model, club, mp = null, faces = new Map()) {
  const head = (icon, t, sub = '') => `<div class="sh"><span class="si">${rvIcon(icon, '#fff', 26)}</span><b class="osw">${esc(t)}</b>${sub ? `<em>${esc(sub)}</em>` : ''}</div>`;
  // Every section is a fixed grid, so the picture stays aligned whatever the data: paired good/work rows, always three targets, always six numbers.
  const item = (r, kind) => (r ? `<div class="it"><span class="ri">${rvIcon(r.icon ?? 'team', '#fff', 26)}</span><div><b>${esc(r.lead ?? r.t)}</b><p>${kind ? `<i>${kind}</i>` : ''}${esc(r.text ?? r.tr)}</p></div></div>` : '<div class="it none"><span class="ri"></span><div><b>Nothing more to flag</b></div></div>');
  const good = model.good.slice(0, 4), work = model.work.slice(0, 4);
  const pairs = Array.from({ length: Math.max(good.length, work.length, 1) }, (_, i) => `<div class="pr">${item(good[i])}${item(work[i])}</div>`).join('');
  const N = model.numbers ?? {}, nv = (k, i) => N[k]?.[i];
  // next match: three targets; topped up from the team numbers when fewer came out of the review
  const nx = [...model.next];
  const topUp = [];
  if (model.ev?.rows?.find((r) => r.k === 'Players in position')?.a != null) { const a = model.ev.rows.find((r) => r.k === 'Players in position').a; topUp.push({ k: 'In position', a, b: Math.min(95, Math.ceil((a + 6) / 5) * 5), u: '%' }); }
  if (nv('pass', 0) != null) topUp.push({ k: 'Pass accuracy', a: nv('pass', 0), b: Math.min(95, Math.ceil((nv('pass', 0) + 4) / 5) * 5), u: '%' });
  if (nv('tackle', 0) != null) topUp.push({ k: 'Tackle success', a: nv('tackle', 0), b: Math.min(90, Math.ceil((nv('tackle', 0) + 8) / 5) * 5), u: '%' });
  for (const t of topUp) if (nx.length < 3 && !nx.some((x) => x.k === t.k)) nx.push(t);
  const nxHtml = nx.slice(0, 3).map((t) => { const f = t.lower ? Math.min(1, t.b / Math.max(1, t.a)) : Math.min(1, t.a / Math.max(1, t.b)); return `<div class="nx">${ring(f, '#ff8a3d', `${t.a}${t.u}`, 92, 28)}<span>${esc(t.k)}</span><b class="osw">${t.lower ? 'Under' : 'Target'} ${t.b}${t.u}</b></div>`; }).join('');
  // the numbers: six slots, each a label over a pair of rings (ours, theirs). Event counters when EA sent them, EA's match numbers otherwise.
  const TONE = { good: '#4be08a', even: '#b9c4d9', bad: '#ff7d72' };
  const slot = (label, a, b, { pct = false, lower = false } = {}) => {
    if (a == null) return `<div class="ns"><span>${esc(label)}</span><div class="np"><i>–</i></div></div>`;
    const A = +a || 0, B = b == null ? null : +b || 0, sh = (v) => (pct ? v / 100 : v / (((A + (B ?? 0)) || 1))), t = B == null || A === B ? 'even' : (lower ? A < B : A > B) ? 'good' : 'bad', f = (v) => (pct ? `${Math.round(v)}%` : v);
    return `<div class="ns"><span>${esc(label)}</span><div class="np">${ring(sh(A), TONE[t], f(A), 78, pct ? 21 : 25)}${B == null ? '' : `<i>vs</i>${ring(sh(B), '#6b7da0', f(B), 78, pct ? 21 : 25)}`}</div></div>`;
  };
  const slots = model.ev ? model.ev.rows.map((r) => slot(r.k.replace('Players in position', 'In position'), r.a, r.b, { pct: r.u === '%', lower: !!r.lower }))
    : [slot('Shots', ...N.shots ?? []), slot('Pass accuracy', ...(N.pass ?? []), { pct: true }), slot('Tackle success', ...(N.tackle ?? []), { pct: true }), slot('Dribbles', ...(N.dribbles ?? [])), slot('Passes attempted', ...(N.attempted ?? [])), slot('Saves', ...(N.saves ?? []))];
  const nsub = model.ev ? `EA event counters for ${model.ev.apps} of ${model.ev.of} of our players · us first, then ${model.opp}` : 'No event counters for this match: EA sends them for league and playoff games only';
  const recs = model.recs.slice(0, 4);
  const sh = model.shape;
  // lineup: the field view picture (same marks and colours as the match picture) when the picture model is at hand, the plain shape otherwise
  let lineup;
  if (mp) {
    const fp = matchPicture(mp, club, faces, 'fieldparts');
    const lnr = mp.lines.map((l) => `<div class="lr">${ring(l.r / 10, BAND[band(l.r)], r1(l.r), 78, 26)}<span>${esc(l.t)}</span></div>`).join('');
    lineup = { css: fp.css.split('\n').filter((l) => /^\.(fv|pitch|pl|fw|rt|nm|evs|ev|crown|hud|eb)\b/.test(l)).join('\n') + `.lp{width:616px;height:399px;overflow:hidden;border-radius:14px}.lp .fv{zoom:.55;padding:0}.lrs{display:grid;grid-template-columns:repeat(${Math.min(4, Math.max(1, mp.lines.length))},1fr);gap:16px;width:100%}.lr{display:grid;justify-items:center;gap:6px}.lr span{font:700 20px Inter;letter-spacing:.18em;color:var(--soft)}`, left: `<div class="lp">${fp.fv}</div>`, rings: `<div class="lrs">${lnr}</div>` };
  } else lineup = { css: '', left: shapeDiagram(model, 616, 250), rings: '' };
  const css = `${RING_CSS}${lineup.css}
body:before{background:radial-gradient(900px 340px at 50% -12%,rgba(232,101,26,.26),transparent 65%),linear-gradient(180deg,#140c07,#0a0705)}
.top{padding-bottom:6px}.big{font:700 70px/1.05 Oswald;letter-spacing:.03em;margin-top:4px;display:block;text-transform:uppercase}.sub{font:600 25px/1.3 Inter;color:var(--soft);margin-top:2px}
.sec{margin:26px 40px 0}.sh{display:flex;align-items:center;gap:12px;border-bottom:2px solid var(--line);padding-bottom:9px;margin-bottom:10px}.sh b{font:600 31px/1 Oswald;letter-spacing:.08em}.sh em{margin-left:auto;font:500 19px Inter;color:var(--mute);font-style:normal}.si{display:inline-flex;width:40px;height:40px;border-radius:11px;background:var(--red);align-items:center;justify-content:center}
.lu{display:grid;grid-template-columns:616px 1fr;gap:30px;align-items:center}.lside{display:grid;gap:18px;justify-items:start}.lside .shape b{display:block;font:700 84px/1 Oswald;letter-spacing:.04em}.lside .shape span{font:700 26px Inter;color:#e1e8f5}.lside em{font:500 20px/1.3 Inter;color:var(--mute);font-style:normal}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:0 36px;margin:26px 40px 0}.cols .sh{margin-bottom:0}.pr{display:grid;grid-template-columns:1fr 1fr;gap:0 36px;margin:0 40px}
.it{display:grid;grid-template-columns:46px 1fr;gap:14px;padding:12px 0;border-bottom:1px solid var(--line);min-height:112px;align-items:start}.it.none{opacity:.35}
.ri{width:44px;height:44px;border-radius:12px;background:rgba(255,255,255,.07);border:1px solid var(--line);display:grid;place-items:center}
.it b{font:800 25px/1.2 Inter;color:#fff;display:block}.it p{font:500 22px/1.3 Inter;color:#cfd8e8;margin-top:3px}.it i{font:800 17px Inter;letter-spacing:.16em;text-transform:uppercase;font-style:normal;color:var(--red2);margin-right:10px}
.nxs{display:grid;grid-template-columns:repeat(3,1fr);margin-top:6px}.nx{display:grid;justify-items:center;gap:6px;text-align:center}.nx span{font:700 21px Inter;color:#cfd8e8}.nx b{font:600 24px/1 Oswald;letter-spacing:.04em}
.ng{display:grid;grid-template-columns:repeat(3,1fr);gap:20px 24px;margin-top:8px}.ns{display:grid;justify-items:center;gap:8px}.ns>span{font:700 19px Inter;letter-spacing:.1em;text-transform:uppercase;color:var(--soft);text-align:center}.np{display:flex;align-items:center;gap:10px;min-height:78px}.np i{font:600 16px Inter;color:var(--mute);font-style:normal}
.last{padding-bottom:34px}.rg{display:grid;grid-template-columns:1fr 1fr;gap:0 36px}.rg .it{min-height:132px}`;
  return postPage(css, `<div class="top ph"><div class="eyebrow">${esc(club?.name ?? SITE)} · Match review · vs ${esc(model.opp)}</div><div class="big">${esc(model.title)}</div><div class="sub">${esc(model.sub)}</div></div>
<div class="sec">${head('me', 'How we lined up')}<div class="lu"><div>${lineup.left}</div><div class="lside"><div class="shape"><b class="osw">${esc(sh.label)}</b><span>${sh.humans} player${sh.humans === 1 ? '' : 's'}${sh.ai ? ` and ${sh.ai} AI slot${sh.ai === 1 ? '' : 's'}` : ''}</span></div>${lineup.rings}<em>Shape from where the players lined up${mp ? '; the rings are the rating of each line' : ''}. EA does not record which slot the AI took.</em></div></div></div>
<div class="cols"><div>${head('check', 'What went well')}</div><div>${head('assist', 'What to work on')}</div></div>${pairs}
<div class="sec">${head('goal', 'Next match')}<div class="nxs">${nxHtml}</div></div>
<div class="sec">${head('flow', model.ev ? 'From the event data' : 'From the match numbers', nsub)}<div class="ng">${slots.join('')}</div></div>
<div class="sec last">${head('swap', 'Recommendations for the squad')}<div class="rg">${recs.map((r) => item(r, 'Try')).join('')}${recs.length % 2 ? item(null) : ''}</div></div>
<div class="fill"></div>`);
}

// The website's dial (next/lib/widgets.mjs dial + widgets.css): 80 box, r 31, 8 wide round-cap arc over a faint track, value centred. Inline, no card.
export const ring = (frac, color, label, size = 70, fs = null) => { const r = 31, c = 2 * Math.PI * r, k = Math.max(0.02, Math.min(1, frac)); return `<span class="dr" style="width:${size}px;height:${size}px"><svg viewBox="0 0 80 80" width="${size}" height="${size}" style="transform:rotate(-90deg)"><circle cx="40" cy="40" r="${r}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="8"/><circle cx="40" cy="40" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(c * k).toFixed(1)} ${c.toFixed(1)}"/></svg><b style="font-size:${fs ?? Math.round(size * 0.32)}px">${label}</b></span>`; };
const RING_CSS = '.dr{position:relative;display:inline-block;flex:none}.dr b{position:absolute;inset:0;display:grid;place-items:center;font-family:Oswald;font-weight:700;font-variant-numeric:tabular-nums;color:#fff}';

// ---------- merged match picture (message 1 of a result): scoreboard → goals and assists + man of the match → stats → rating by line → field view ----------
// Model from scripts/lib/matchpicture.mjs. faces: Map(EA player key → data URI); anyone without one gets a drawn avatar. Gold is for the
// man of the match only (the one special callout); everything else is the plain palette.
const MEDAL = (c = '#efcf7a', s = 40) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}"><path d="M6.5 1.5h4l2 6.5-3 .6zM17.5 1.5h-4l-2 6.5 3 .6z" fill="${c}" opacity=".6"/><circle cx="12" cy="15.2" r="7" fill="${c}"/><circle cx="12" cy="15.2" r="4.6" fill="none" stroke="#0b0f16" stroke-opacity=".45" stroke-width="1.4"/><path d="M12 11.8l1.1 2.3 2.5.3-1.8 1.7.5 2.5-2.3-1.2-2.3 1.2.5-2.5-1.8-1.7 2.5-.3z" fill="#0b0f16" fill-opacity=".5"/></svg>`;
const initials = (name) => String(name ?? '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || '?';
const avatar = (p, faces, size, ring = null, ringW = 0) => {
  const src = faces?.get(String(p.k));
  const shadow = ring ? `box-shadow:0 0 0 ${ringW}px ${ring},0 10px 24px rgba(0,0,0,.55)` : 'box-shadow:0 8px 20px rgba(0,0,0,.5)';
  return `<span style="display:inline-block;width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;flex:none;${shadow};background:linear-gradient(160deg,#3a4c72,#101827)">${src
    ? `<img src="${src}" width="${size}" height="${size}" style="display:block;object-fit:cover">`
    : `<span style="display:grid;place-items:center;width:100%;height:100%;font:700 ${Math.round(size * 0.4)}px Oswald;letter-spacing:.04em;color:#cfd8e8;text-transform:uppercase">${esc(initials(p.n))}</span>`}</span>`;
};
const GENERIC_BUST = (h = 200) => `<svg viewBox="0 0 200 232" width="${Math.round(h * 0.86)}" height="${h}" style="display:block"><defs><linearGradient id="gb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a8aa6"/><stop offset="1" stop-color="#4a5973"/></linearGradient></defs><path d="M4 232c0-46 38-70 96-70s96 24 96 70z" fill="url(#gb)"/><ellipse cx="100" cy="86" rx="42" ry="50" fill="url(#gb)"/><rect x="82" y="124" width="36" height="44" rx="14" fill="url(#gb)"/></svg>`;
// part 'board' = scoreboard, goals and assists, man of the match, the stats; part 'pitch' = rating by line, field view, every rating. Both on the POST canvas.
export function matchPicture(mp, club, faces = new Map(), part = 'board') {
  const TONE = { good: '#4be08a', even: '#efcf7a', bad: '#ff7d72' };
  // Stat meter: an inline donut with the number in the middle, one per team, no card behind it.
  const donut = (frac, color, label) => ring(frac, color, label, 92, String(label).includes('%') ? 25 : 30);
  const row = (r) => {
    const d = r.a - r.b, tol = r.tol ?? 0, tone = Math.abs(d) <= tol ? 'even' : (r.lower ? d < 0 : d > 0) ? 'good' : 'bad';
    const frac = (v) => (r.kind === 'pct' ? v / 100 : r.kind === 'rate' ? v / 10 : v / ((r.a + r.b) || 1));
    const lab = (v) => (r.kind === 'pct' ? `${v}%` : r.kind === 'rate' ? v.toFixed(1) : `${v}`);
    const sign = d > 0 ? '+' : d < 0 ? '−' : '';
    const delta = r.kind === 'pct' ? `${sign}${Math.abs(d)} pts` : r.kind === 'rate' ? `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}` : `${sign}${Math.abs(d)}`;
    return `<div class="sr"><div class="dc">${donut(frac(r.a), TONE[tone], lab(r.a))}</div><div class="sm"><span>${r.k}</span><b class="chipd ${tone}">${tone === 'even' ? 'Level' : delta}</b></div><div class="dc">${donut(frac(r.b), '#6b7da0', lab(r.b))}</div></div>`;
  };
  const crow = (p) => `<div class="cr"><b class="osw">${esc(String(p.n).length > 14 ? `${String(p.n).slice(0, 13)}…` : p.n)}</b><span class="ic">${REVIEW_ICON.goal('#ff8a3d', 32).repeat(p.g)}${REVIEW_ICON.assist('#efcf7a', 32).repeat(p.a)}</span></div>`;
  const contrib = mp.contrib.slice(0, 6);
  const motm = mp.motm;
  const motmCell = motm ? `<div class="mo"><div class="glow"></div><div class="bw">${faces.get(String(motm.k)) ? `<img src="${faces.get(String(motm.k))}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">` : GENERIC_BUST(200)}<span class="mb">${MEDAL('#efcf7a', 46)}</span></div><div class="ml"><div class="lab gold">${MEDAL('#efcf7a', 26)}<span>Man of<br>the match</span></div><div class="mt"><b class="osw" style="font-size:${Math.max(22, Math.min(34, Math.floor(165 / (String(motm.n).length * 0.47))))}px">${esc(motm.n)}</b><em class="osw gold">${r1(motm.r)}</em></div></div></div>` : '';
  const GR = [['goalkeeper', 7], ['defender', 27], ['midfielder', 52], ['forward', 79]];
  const LATS = { 1: [.5], 2: [.3, .7], 3: [.18, .5, .82], 4: [.1, .37, .63, .9], 5: [.08, .29, .5, .71, .92] };
  const slots = [];
  for (const [pos, bx] of GR) {
    const g = mp.players.filter((p) => p.pos === pos).sort((a, b) => b.r - a.r);
    const lat = LATS[g.length] ?? g.map((_, j) => .08 + .84 * j / Math.max(1, g.length - 1));
    g.forEach((p, j) => slots.push({ p, x: g.length >= 4 ? bx + (j % 2 ? 6.5 : -6.5) : bx, y: 6 + 58 * lat[j] }));
  }
  const stripes = Array.from({ length: 7 }, (_, k) => `<rect x="${7.5 + 15 * k}" width="7.5" height="68" fill="#17603a"/>`).join('');
  const marks = slots.map(({ p, x, y }) => {
    const b = band(p.r, p.mom), c = BAND[b], big = b === 'gold', sz = big ? 92 : 76;
    const ev = (p.g ? `<span class="ev">${REVIEW_ICON.goal('#0b0f16', 22)}${p.g > 1 ? `<small>×${p.g}</small>` : ''}</span>` : '') + (p.a ? `<span class="ev as">${REVIEW_ICON.assist('#0b0f16', 22)}</span>` : '');
    return `<div class="pl" style="left:${(x / 105) * 100}%;top:${(y / 68) * 100}%"><div class="fw">${avatar(p, faces, sz, c, big ? 7 : 5)}<span class="rt ${big ? 'g' : ''}" style="${big ? '' : `border-color:${c};color:${c}`}">${r1(p.r)}</span>${ev ? `<span class="evs">${ev}</span>` : ''}${big ? `<span class="crown">${MEDAL('#2d1f06', 30)}</span>` : ''}</div><div class="nm ${big ? 'g' : ''}">${esc(String(p.n).length > 13 ? `${String(p.n).slice(0, 12)}…` : p.n)}</div></div>`;
  }).join('');
  const teamRing = ring(mp.avg / 10, '#efcf7a', r1(mp.avg), 84, 28);
  const opp = String(mp.opp);
  const css = `${RING_CSS}
.st .sr{flex:none!important;max-height:none!important;height:80px!important}.gm{min-height:196px!important}.st{flex:none!important}.sm{gap:5px!important}.sm span{font-size:22px!important}.chipd{font-size:22px!important;padding:4px 14px 2px!important}
.dsub{display:flex;justify-content:space-between;align-items:baseline;padding:16px 0 4px;border-top:2px solid rgba(255,255,255,.1);margin-top:6px}.dsub b{font:700 22px Inter;letter-spacing:.26em;text-transform:uppercase;color:#e1e8f5}.dsub span{font:600 18px Inter;color:var(--mute)}.dnote{font:500 20px Inter;color:var(--soft);padding:10px 0 0}
body:before{background:radial-gradient(900px 420px at 82% -10%,rgba(232,101,26,.3),transparent 65%),linear-gradient(180deg,#140c07,#0a0705)}
.lab{font:700 18px Inter;letter-spacing:.22em;text-transform:uppercase;color:var(--soft)}
.sb{padding-bottom:0;text-align:center;position:relative}.rl{display:grid;grid-template-columns:1fr 1fr;gap:0 36px;margin:6px 40px 0;padding-bottom:10px}.rr{display:grid;grid-template-columns:70px 1fr 64px 76px;align-items:center;gap:10px;height:58px;border-bottom:1px solid rgba(255,255,255,.07)}.rr b{font:700 30px/1 Oswald}.rr .nm2{font:700 25px Inter;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rr .ps{font:700 18px Inter;letter-spacing:.18em;color:var(--soft)}.rr .ge{font:700 22px Oswald;color:#ffb27a;text-align:right}.ph.pt .big{font:700 52px/1.05 Oswald;letter-spacing:.03em;text-transform:uppercase;margin-top:4px;display:block}
.srow{display:grid;grid-template-columns:1fr 420px 1fr;align-items:center;margin-top:14px}
.team{display:grid;justify-items:center;gap:6px}.team b{font:600 40px/1.1 Oswald;letter-spacing:.06em;text-transform:uppercase;max-width:330px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mid b{display:block;font:700 176px/1 Oswald;text-shadow:0 10px 50px rgba(232,101,26,.6)}.mid .pill{margin-top:-6px}
.gm{display:grid;grid-template-columns:1fr 400px;gap:0;margin:20px 40px 0;border-top:2px solid rgba(255,255,255,.1);padding-top:20px;min-height:214px;align-items:stretch}
.gl{padding-right:30px;display:grid;align-content:center}.legend{display:flex;gap:24px;font:600 22px Inter;color:#b9c4d9;margin-bottom:6px}.legend span{display:inline-flex;align-items:center;gap:8px}
.cr{display:flex;justify-content:space-between;align-items:center;height:52px;border-bottom:1px solid rgba(255,255,255,.07)}.cr b{font:600 28px/1 Oswald;letter-spacing:.04em}.ic{display:inline-flex;gap:8px}
.mo{position:relative;contain:size;border-left:2px solid rgba(239,207,122,.4);padding-left:32px;display:grid;align-items:center}
.ml{display:grid;gap:14px;max-width:196px;z-index:2}.ml .lab{display:flex;align-items:center;gap:10px;font-size:19px;line-height:1.25;letter-spacing:.13em;white-space:nowrap}.ml .lab svg{flex:none}
.mt{display:grid;gap:0;text-align:left}.mt b{font:600 34px/1.05 Oswald;letter-spacing:.04em;white-space:nowrap}.mt em{font:700 60px/1.05 Oswald;font-style:normal}
.bw{position:absolute;right:30px;top:50%;height:70%;max-height:168px;aspect-ratio:200/232;line-height:0;z-index:1;transform:translateY(-50%)}.bw svg{width:100%;height:100%}
.mb{position:absolute;left:-14px;bottom:6px;line-height:0;filter:drop-shadow(0 4px 10px rgba(0,0,0,.55))}
.glow{position:absolute;right:-30px;top:-10px;bottom:-30px;aspect-ratio:1;background:radial-gradient(closest-side,rgba(239,207,122,.13),rgba(239,207,122,.05) 55%,rgba(239,207,122,0));z-index:0}
.st{margin:18px 40px 0;border-top:2px solid rgba(255,255,255,.1);flex:1 1 auto;display:flex;flex-direction:column}.st .sr{flex:1 1 120px;max-height:196px}
.sr,.sh{display:grid;grid-template-columns:340px 1fr 340px;align-items:center}.sr{height:132px;border-bottom:1px solid rgba(255,255,255,.07)}
.dc{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}.dc svg{display:block}
.sh{height:84px}.sh .dc{flex-direction:row;gap:14px}.sh .lab{font-size:26px;color:#e1e8f5}
.sm{text-align:center;display:grid;justify-items:center;gap:10px}.sm span{font:700 25px Inter;letter-spacing:.14em;text-transform:uppercase;color:#e1e8f5}
.chipd{font:700 26px/1 Oswald;letter-spacing:.06em;padding:6px 16px 4px;border-radius:999px;border:2px solid}
.chipd.good{color:#4be08a;background:rgba(75,224,138,.12);border-color:rgba(75,224,138,.45)}.chipd.even{color:#efcf7a;background:rgba(239,207,122,.12);border-color:rgba(239,207,122,.45)}.chipd.bad{color:#ff7d72;background:rgba(255,125,114,.12);border-color:rgba(255,125,114,.45)}
.key{display:flex;gap:30px;justify-content:center;padding:12px 0 2px;font:600 22px Inter;color:#b9c4d9}.key i{display:inline-block;width:14px;height:14px;border-radius:50%;margin-right:9px}
.ln4{display:grid;grid-template-columns:repeat(${Math.max(1, mp.lines.length)},1fr);gap:20px;margin:10px 40px 0;padding:16px 0 50px;border-top:2px solid rgba(255,255,255,.1);position:relative}
.ln{display:grid;justify-items:center;gap:6px;grid-template-rows:auto 48px auto}.ln b{font:700 32px/1 Oswald}.lb{display:flex;align-items:flex-end;width:52px;height:48px;border-radius:10px;background:rgba(255,255,255,.06)}.lb i{display:block;width:100%;border-radius:10px}.ln .lab{font-size:21px;color:#e1e8f5}
.cap{position:absolute;left:0;right:0;bottom:16px;text-align:center;font-size:19px}
.fv{padding:0 40px}.pitch{position:relative;width:1120px;height:725px;border-radius:24px;overflow:hidden;box-shadow:0 0 0 2px rgba(255,255,255,.08)}
.pl{position:absolute;transform:translate(-50%,-44%);display:grid;justify-items:center}
.fw{position:relative}.rt{position:absolute;left:50%;bottom:-18px;transform:translateX(-50%);font:700 28px/1 Oswald;background:#0b0f16;border:3px solid;border-radius:999px;padding:3px 12px 2px;white-space:nowrap}
.rt.g{background:var(--gold);color:#2d1f06;border-color:#fff1c2;font-size:34px}
.nm{margin-top:24px;font:700 25px Inter;color:#fff;text-shadow:0 0 6px #0b0f16,0 0 3px #0b0f16,0 2px 6px #0b0f16;white-space:nowrap}.nm.g{color:#fff1c2;font-size:27px}
.evs{position:absolute;left:-14px;top:-8px;display:flex;flex-direction:column;gap:4px}
.ev{display:flex;align-items:center;background:#fff;border-radius:999px;padding:4px 7px;box-shadow:0 3px 10px rgba(0,0,0,.5);font:700 18px Oswald;gap:2px}.ev small{font-size:18px;color:#0b0f16}.ev.as{background:#efcf7a}
.crown{position:absolute;right:-12px;top:-14px;width:46px;height:46px;border-radius:50%;background:var(--gold);display:grid;place-items:center;box-shadow:0 4px 14px rgba(0,0,0,.55)}
.hud{position:absolute;display:flex;align-items:center;gap:14px}.hud.l{left:26px;top:22px}.hud.r{right:26px;top:16px;flex-direction:column;gap:2px}
.eb{font:800 21px Inter;letter-spacing:.3em;text-transform:uppercase;color:#ffffffb8;text-shadow:0 2px 6px #0b0f16}
.fkey{display:flex;gap:28px;justify-content:center;flex-wrap:wrap;padding:18px 0 34px;font:600 22px Inter;color:#b9c4d9}.fkey i{display:inline-block;width:14px;height:14px;border-radius:50%;margin-right:9px}`;
  const dp = mp.deeper;
  const deeperHtml = dp ? `<div class="dsub"><b>Deeper stats</b><span>${dp.events ? `EA event counters · ${dp.apps} of ${dp.of} of ours, ${dp.appsThem} of ${dp.ofThem} of theirs` : 'from EA match numbers'}</span></div>${dp.rows.map(row).join('')}${dp.events ? '' : '<div class="dnote">Event stats (shots on target, aerials, fouls, possession and more) are not sent for friendlies.</div>'}` : '';
  const boardHtml = `<div class="sb ph">
  <div class="eyebrow">${esc(club?.name ?? SITE)} · ${mp.mode} · ${esc(when(mp.ts))}</div>
  <div class="srow">
    <div class="team">${crest(club?.crest, club?.name ?? SITE, 150, true)}<b class="osw">${esc(String(club?.name ?? SITE).replace(/\s+FC$/i, ''))}</b></div>
    <div class="mid"><b class="osw">${mp.gf}–${mp.ga}</b><span class="pill ${mp.res}">${RESULT[mp.res] ?? ''}</span></div>
    <div class="team">${crest(mp.oppCrest, opp, 150, false)}<b class="osw">${esc(opp)}</b></div>
  </div>
</div>
<div class="gm">
  <div class="gl"><div class="legend"><span>${REVIEW_ICON.goal('#ff8a3d', 30)}Goal</span><span>${REVIEW_ICON.assist('#efcf7a', 30)}Assist</span></div>${contrib.length ? contrib.map(crow).join('') : '<div class="cr"><b class="osw">No goals for us</b></div>'}</div>
  ${motmCell}
</div>
<div class="st">
  <div class="sh"><div class="dc">${crest(club?.crest, club?.name ?? SITE, 54, true)}<span class="lab">${esc(String(club?.name ?? SITE).replace(/\s+FC$/i, '').split(' ')[0])}</span></div><div class="sm"></div><div class="dc">${crest(mp.oppCrest, opp, 54, false)}<span class="lab">${esc(opp.length > 12 ? `${opp.slice(0, 11)}…` : opp)}</span></div></div>
  ${mp.rows.map(row).join('')}
  ${deeperHtml}
  <div class="key"><span><i style="background:#4be08a"></i>Ahead</span><span><i style="background:#efcf7a"></i>Level</span><span><i style="background:#ff7d72"></i>Behind</span></div>
</div>`;
  const linesHtml = `<div class="ln4">${mp.lines.map((l) => { const c = BAND[band(l.r)]; return `<div class="ln"><b class="osw" style="color:${c}">${r1(l.r)}</b><div class="lb"><i style="height:${Math.max(20, Math.min(100, Math.round(((l.r - 6) / 2) * 100)))}%;background:${c}"></i></div><span class="lab">${l.t}</span></div>`; }).join('')}<span class="lab cap">Rating by line</span></div>`;
  const fvHtml = `<div class="fv"><div class="pitch"><svg viewBox="0 0 105 68" style="position:absolute;inset:0;width:100%;height:100%"><defs><radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></radialGradient></defs>
<rect width="105" height="68" fill="#14502e"/>${stripes}<g fill="none" stroke="#ffffffb0" stroke-width=".3"><rect x="1" y="1" width="103" height="66"/><line x1="52.5" y1="1" x2="52.5" y2="67"/><circle cx="52.5" cy="34" r="9.15"/><rect x="1" y="13.84" width="16.5" height="40.32"/><rect x="1" y="24.84" width="5.5" height="18.32"/><rect x="87.5" y="13.84" width="16.5" height="40.32"/><rect x="98.5" y="24.84" width="5.5" height="18.32"/></g><rect width="105" height="68" fill="url(#vig)"/></svg>
<div class="hud l"><span class="eb">Field view</span></div><div class="hud r">${teamRing}<span class="eb">Team rating</span></div>${marks}</div>
<div class="fkey"><span><i style="background:#efcf7a"></i>Man of the match</span><span><i style="background:#4be08a"></i>7 and up</span><span><i style="background:#ff9f43"></i>6 to 6.9</span><span><i style="background:#ff7d72"></i>Under 6</span></div></div>`;
  const rank = [...mp.players].sort((a, b) => b.r - a.r || String(a.n).localeCompare(String(b.n)));
  const ratings = `<div class="sec" style="margin:14px 40px 0"><div class="lab" style="border-bottom:2px solid var(--line);padding-bottom:8px">Every rating</div></div><div class="rl">${rank.map((p) => { const c = BAND[band(p.r, p.mom)]; return `<div class="rr"><b style="color:${c}">${r1(p.r)}</b><span class="nm2">${esc(p.n)}</span><span class="ps">${esc(POSLABEL[p.pos] ?? '')}</span><span class="ge">${p.g ? `${p.g}G ` : ''}${p.a ? `${p.a}A` : ''}</span></div>`; }).join('')}</div>`;
  const pitchHead = `<div class="ph pt"><div class="eyebrow">${esc(club?.name ?? SITE)} · Field view · vs ${esc(opp)}</div><div class="big">${mp.gf}–${mp.ga} · ${RESULT[mp.res] ?? ''}</div></div>`;
  if (part === 'fieldparts') return { css, fv: fvHtml.slice(0, fvHtml.indexOf('<div class="fkey">')) + '</div>' }; // the field view alone, for the match review
  // The board is landscape (2 × POST.W): header and score across the top. Below, goals and assists + the man of the match on the left, and ONE stats
  // column on the right: two teams only (ours | theirs), the main stats and then the deeper stats stacked under them, so no stat ever moves to a third or fourth column.
  // The board is landscape (2 × POST.W) and flows top to bottom at full width: header and score, then goals and assists beside the man of the match,
  // then ONE stats table (ours | stat | theirs) with the main stats and the deeper stats stacked under it. Larger rings and text so it reads on a phone.
  const wide = `body{width:${POST.BOARD_W}px}.ph{padding:26px 80px 0}.srow{grid-template-columns:1fr 640px 1fr!important}.mid b{font-size:200px!important}
.gm{margin:20px 80px 0!important;grid-template-columns:1fr 760px!important}.cr{height:60px}.cr b{font-size:34px}.gl .legend{font-size:26px}
.st{margin:18px 80px 0!important}.st .sr,.sh{grid-template-columns:1fr 700px 1fr!important}.st .sr{height:150px!important}.sh{height:84px}
.dc{flex-direction:row!important}.sm span{font-size:32px!important}.chipd{font-size:32px!important;padding:6px 16px 4px!important}.sm{gap:10px!important}
.dsub{padding:20px 0 4px}.dsub b{font-size:26px}.dnote{font-size:24px}.key{font-size:26px}`;
  const iG = boardHtml.indexOf('<div class="gm">'), iS = boardHtml.indexOf('<div class="st">');
  const sbHtml = boardHtml.slice(0, iG), gmHtml = boardHtml.slice(iG, iS), stHtml = boardHtml.slice(iS);
  return postPage(part === 'pitch' ? css : css + wide, part === 'pitch' ? `${pitchHead}${linesHtml}${fvHtml}${ratings}<div class="fill"></div>` : `${sbHtml}${gmHtml}${stHtml}<div class="fill"></div>`);
}

// ---------- what gets drawn, and the manifest the bot reads ----------
const hash = (x) => crypto.createHash('sha1').update(JSON.stringify([TEMPLATE_VERSION, x])).digest('hex').slice(0, 10);

// ---------- banners (fixed pictures for the fun, discovery and match-night messages) ----------
// The bot can't draw a picture per member on the fly, so these are drawn once at build time: a wide banner that sets the
// scene, with the names, reasons and times left to the message text. Stable file names (the ?v= in the URL busts Discord's cache).
const BANNER_CSS = 'body{height:300px}.bn{position:absolute;inset:0;display:flex;align-items:center;gap:56px;padding:0 76px}.bn h1{font:700 104px/.95 Oswald;text-transform:uppercase;letter-spacing:.03em;text-shadow:0 8px 40px rgba(232,101,26,.55)}.bn p{margin-top:16px;font:600 26px Inter;letter-spacing:.22em;text-transform:uppercase;color:var(--soft)}.art{flex:none}';
export const BANNERS = {
  checkin: () => checkinBanner(), // match-night Check-in post (scripts/cards-events.mjs)
  jail: () => page(`${BANNER_CSS}.bars{position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0 78px,rgba(255,255,255,.07) 78px 90px)}`,
    `<div class="bars"></div><div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 40 40"><rect x="4" y="3" width="32" height="34" rx="3" fill="#0b0f16" stroke="#efcf7a" stroke-width="1.6"/><g stroke="#efcf7a" stroke-width="1.6"><path d="M12 3v34M20 3v34M28 3v34"/></g><circle cx="20" cy="20" r="3.2" fill="#e8651a" stroke="#0b0f16" stroke-width="1"/></svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">County Jail</h1><p>Just for fun · bail is one tap</p></div></div><div class="brand">${esc(SITE)}</div>`),
  wheel: () => page(`${BANNER_CSS}`, `<div class="bn"><svg class="art" width="210" height="210" viewBox="-50 -50 100 100"><g transform="rotate(-20)"><circle r="44" fill="#c9993a"/><path d="M0 0L0-40A40 40 0 0 1 40 0Z" fill="#e8651a"/><path d="M0 0L40 0A40 40 0 0 1 0 40Z" fill="#1f2a3c"/><path d="M0 0L0 40A40 40 0 0 1-40 0Z" fill="#b8470c"/><path d="M0 0L-40 0A40 40 0 0 1 0-40Z" fill="#2a3446"/><circle r="12" fill="#efcf7a"/></g><path d="M0-52L7-42H-7Z" fill="#fff1c2"/></svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">Spin the wheel</h1><p>Let fate pick</p></div></div><div class="brand">${esc(SITE)}</div>`),
  discovery: () => page(BANNER_CSS, `<div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 40 40"><circle cx="17" cy="17" r="10.5" fill="none" stroke="#efcf7a" stroke-width="2.6"/><path d="M25 25l10 10" stroke="#efcf7a" stroke-width="3.4" stroke-linecap="round"/><path d="M17 11.5l1.6 3.4 3.7.4-2.8 2.5.8 3.7-3.3-1.9-3.3 1.9.8-3.7-2.8-2.5 3.7-.4z" fill="#e8651a"/></svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">Discovery</h1><p>Worth knowing · shared by a teammate</p></div></div><div class="brand">${esc(SITE)}</div>`),
  channel: () => page(BANNER_CSS, `<div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 40 40"><rect x="3" y="8" width="34" height="22" rx="3" fill="#0b0f16" stroke="#efcf7a" stroke-width="2"/><path d="M15 14l11 5-11 5z" fill="#e8651a"/><path d="M13 34h14" stroke="#efcf7a" stroke-width="2.4" stroke-linecap="round"/></svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">Not live</h1><p>Back on air soon · follow the channel</p></div></div><div class="brand">${esc(SITE)}</div>`),
  onair: () => page(BANNER_CSS, `<div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 40 40"><circle cx="20" cy="20" r="6" fill="#e8651a"/><g fill="none" stroke="#efcf7a" stroke-width="2.4" stroke-linecap="round"><path d="M11 11a13 13 0 0 0 0 18M29 11a13 13 0 0 1 0 18"/><path d="M6 6a20 20 0 0 0 0 28M34 6a20 20 0 0 1 0 28"/></g></svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">On air</h1><p>Live now · come and watch</p></div></div><div class="brand">${esc(SITE)}</div>`),
  matchnight: () => page(`${BANNER_CSS}.ln{position:absolute;inset:34px 60px;border:3px solid rgba(255,255,255,.14);border-radius:10px}.ln:before{content:"";position:absolute;left:50%;top:0;bottom:0;border-left:3px solid rgba(255,255,255,.14)}.ln:after{content:"";position:absolute;left:50%;top:50%;width:150px;height:150px;margin:-75px;border:3px solid rgba(255,255,255,.14);border-radius:50%}`,
    `<div class="ln"></div><div class="bn" style="justify-content:center;text-align:center"><div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">Match night</h1><p>Be there · tell us if you can play</p></div></div><div class="brand">${esc(SITE)}</div>`),
};

// ---------- family banners: one for every kind of message (bot/banners.js BANNER_SPEC; bot/ui.js withBanner puts it in the panel) ----------
// Gold line icons with one orange accent, the family title, a one-line subtitle and the Phoenix crest on the right. Same layout every time,
// so a reminder, a help menu and a queue board all read as one product. The crest comes from phoenix/overlay (single source).
const G = '#efcf7a', O = '#e8651a';
const ICONS = {
  flame: `<path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-10z" fill="${O}" stroke="${G}" stroke-width="1.4" stroke-linejoin="round"/>`,
  shield: `<path d="M12 2.5l8 2.8v6.2c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V5.3z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="11.5" r="3" fill="${O}"/>`,
  chart: `<path d="M4 20V4M4 20h16" stroke="${G}" stroke-width="1.6" stroke-linecap="round" fill="none"/><rect x="7" y="12" width="3" height="6" fill="${G}"/><rect x="12" y="8" width="3" height="10" fill="${O}"/><rect x="17" y="5" width="3" height="13" fill="${G}"/>`,
  player: `<circle cx="12" cy="8" r="4" fill="${O}"/><path d="M4 21c0-5 4-8 8-8s8 3 8 8z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/>`,
  ball: `<circle cx="12" cy="12" r="9.5" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z" fill="${O}"/>`,
  bolt: `<path d="M13 2L5 13h6l-1 9 8-12h-6z" fill="${O}" stroke="${G}" stroke-width="1.4" stroke-linejoin="round"/>`,
  people: `<circle cx="8" cy="8" r="3" fill="${O}"/><circle cx="17" cy="9" r="2.5" fill="none" stroke="${G}" stroke-width="1.5"/><path d="M2 20c0-4 3-6 6-6s6 2 6 6zM15 20c0-3 2-5 4-5s3 2 3 5z" fill="none" stroke="${G}" stroke-width="1.5" stroke-linejoin="round"/>`,
  hand: `<path d="M7 21v-6L4.6 11a1.6 1.6 0 0 1 2.5-2L9 11V4.6a1.4 1.4 0 0 1 2.8 0V10h.4V3.6a1.4 1.4 0 0 1 2.8 0V10h.4V4.8a1.4 1.4 0 0 1 2.8 0V15c0 3-2 6-5 6z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="19" cy="4" r="2" fill="${O}"/>`,
  trophy: `<path d="M7 3h10v5a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4M12 13v4M8 21h8M9 17h6" fill="none" stroke="${G}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="7" r="1.8" fill="${O}"/>`,
  calendar: `<rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/><rect x="7" y="13" width="4" height="4" rx="1" fill="${O}"/>`,
  pitch: `<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M12 5v14" stroke="${G}" stroke-width="1.4"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="${O}" stroke-width="1.6"/>`,
  search: `<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="${G}" stroke-width="1.8"/><path d="M15.5 15.5L21 21" stroke="${G}" stroke-width="2" stroke-linecap="round"/><circle cx="10.5" cy="10.5" r="2" fill="${O}"/>`,
  id: `<rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="${G}" stroke-width="1.6"/><circle cx="9" cy="11" r="2.2" fill="${O}"/><path d="M13.5 10h5M13.5 14h4M6 16.5c.5-1.6 1.7-2.4 3-2.4s2.5.8 3 2.4" stroke="${G}" stroke-width="1.4" stroke-linecap="round" fill="none"/>`,
  medal: `<path d="M7 2h4l1 6-3 .8zM17 2h-4l-1 6 3 .8z" fill="${G}" opacity=".6"/><circle cx="12" cy="15" r="6.5" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M12 11.5l1.1 2.2 2.4.3-1.8 1.7.5 2.4-2.2-1.2-2.2 1.2.5-2.4-1.8-1.7 2.4-.3z" fill="${O}"/>`,
  spark: `<path d="M12 2l2 6.5L20.5 10 14 12l-2 8-2-8-6.5-2L10 8.5z" fill="${O}" stroke="${G}" stroke-width="1.4" stroke-linejoin="round"/>`,
  book: `<path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 6v14" stroke="${O}" stroke-width="1.6"/>`,
  gear: `<circle cx="12" cy="12" r="3.2" fill="${O}"/><path d="M12 2.5l1.6 2.4 2.8-.6.6 2.8 2.4 1.6-1.6 2.4 1.6 2.4-2.4 1.6-.6 2.8-2.8-.6L12 21.5l-1.6-2.4-2.8.6-.6-2.8L4.6 15.3 6.2 12.9 4.6 10.5l2.4-1.6.6-2.8 2.8.6z" fill="none" stroke="${G}" stroke-width="1.4" stroke-linejoin="round"/>`,
  bell: `<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><circle cx="18" cy="5" r="2.4" fill="${O}"/>`,
  horn: `<path d="M3 10v4h4l8 5V5L7 10zM18 9a4 4 0 0 1 0 6" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><circle cx="20" cy="5" r="1.8" fill="${O}"/>`,
  chat: `<path d="M4 5h16v11H11l-5 4v-4H4z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="9" cy="10.5" r="1.2" fill="${O}"/><circle cx="12.5" cy="10.5" r="1.2" fill="${O}"/><circle cx="16" cy="10.5" r="1.2" fill="${O}"/>`,
  bulb: `<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.8c.6.5 1 1.2 1 2V17h5v-1.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="9" r="2" fill="${O}"/>`,
  inbox: `<path d="M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="8" r="1.8" fill="${O}"/>`,
  crystal: `<circle cx="12" cy="10" r="7" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M7 20h10M9 17l-1 3M15 17l1 3" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/><circle cx="9.5" cy="8" r="1.6" fill="${O}"/>`,
  pad: `<rect x="2.5" y="7" width="19" height="11" rx="5" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M8 10v5M5.5 12.5h5" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/><circle cx="16" cy="11" r="1.4" fill="${O}"/><circle cx="18.5" cy="14" r="1.4" fill="${O}"/>`,
  disk: `<ellipse cx="12" cy="6" rx="8" ry="3" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" fill="none" stroke="${G}" stroke-width="1.6"/><circle cx="17" cy="12.5" r="1.2" fill="${O}"/>`,
  board: `<rect x="3" y="4" width="18" height="13" rx="2" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M8 20l4-3 4 3M7 9l3 3 4-4 3 2" fill="none" stroke="${O}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  antenna: `<circle cx="12" cy="12" r="2.6" fill="${O}"/><g fill="none" stroke="${G}" stroke-width="1.6" stroke-linecap="round"><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9"/><path d="M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15"/></g>`,
  pulse: `<path d="M2 12h5l2-6 4 12 2-6h7" fill="none" stroke="${G}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="21" cy="12" r="1.5" fill="${O}"/>`,
  cake: `<path d="M4 20h16v-7H4zM4 15c2 1.5 4 1.5 4 0 0 1.5 4 1.5 4 0 0 1.5 4 1.5 4 0 0 1.5 2 1.5 4 0M12 13V9" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 3c1 1.5 1.5 2.2 0 3.5-1.5-1.3-1-2 0-3.5z" fill="${O}"/>`,
  door: `<path d="M5 21V4h10v17M3 21h18M15 7l4 1.5V21" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="13" r="1.2" fill="${O}"/>`,
  mic: `<rect x="9" y="3" width="6" height="11" rx="3" fill="${O}"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/>`,
  doc: `<path d="M6 3h9l4 4v14H6z" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 11h7M9 14.5h7M9 18h4" stroke="${O}" stroke-width="1.6" stroke-linecap="round"/>`,
  film: `<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4" stroke="${G}" stroke-width="1.4"/><path d="M10.5 9.5l4 2.5-4 2.5z" fill="${O}"/>`,
  dice: `<rect x="4" y="4" width="16" height="16" rx="3.5" fill="none" stroke="${G}" stroke-width="1.6"/><circle cx="9" cy="9" r="1.5" fill="${O}"/><circle cx="15" cy="15" r="1.5" fill="${O}"/><circle cx="15" cy="9" r="1.5" fill="${G}"/><circle cx="9" cy="15" r="1.5" fill="${G}"/>`,
  note: `<path d="M9 18V5l10-2v13" fill="none" stroke="${G}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.8" fill="${O}"/><circle cx="16.5" cy="16" r="2.8" fill="${O}"/>`,
};
const crestUri = (() => { let c = null; return () => (c ??= (() => { try { return `data:image/png;base64,${fs.readFileSync(path.join(ROOT, 'phoenix/overlay/crest-sm.png')).toString('base64')}`; } catch { return ''; } })()); })();
const familyBanner = (s) => page(`${BANNER_CSS}.bn{padding-right:330px}.bn p{white-space:nowrap;font-size:24px;letter-spacing:.18em}.brand{display:none}.wm{position:absolute;right:64px;top:50%;width:200px;height:200px;transform:translateY(-50%);object-fit:contain;filter:drop-shadow(0 14px 30px rgba(0,0,0,.6));opacity:.95}`,
  `<div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 24 24">${ICONS[s.icon] ?? ICONS.flame}</svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold" style="white-space:nowrap;font-size:${s.title.length <= 10 ? 104 : s.title.length <= 14 ? 88 : 72}px">${esc(s.title)}</h1><p>${esc(s.sub)}</p></div></div>${crestUri() ? `<img class="wm" src="${crestUri()}">` : ''}<div class="brand">${esc(SITE)}</div>`);
// ---------- alert pictures: one drawn picture per alert (bot/banners.js ALERT_KEYS), hazard stripes + a big line icon + the crest ----------
// Warning tone (orange stripes) for things to act on, calm tone (steel) for "back to normal" and "cancelled". The crest comes from phoenix/overlay.
const ALERT_ART = {
  siren: `<path d="M5 20h14v-2a7 7 0 0 0-14 0z" fill="${O}" stroke="${G}" stroke-width="1.4" stroke-linejoin="round"/><path d="M3 20h18M12 3v3M4.5 6.5l2 2M19.5 6.5l-2 2M2.5 12h2.5M19 12h2.5" stroke="${G}" stroke-width="1.6" stroke-linecap="round" fill="none"/>`,
  down: `<circle cx="12" cy="12" r="9" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M12 6v7" stroke="${O}" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="16.8" r="1.4" fill="${O}"/>`,
  up: `<circle cx="12" cy="12" r="9" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M7.5 12.5l3 3 6-7" stroke="${O}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  cancel: `<rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/><path d="M9 13l6 5M15 13l-6 5" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`,
  clock: `<circle cx="12" cy="13" r="8" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M12 8v5l3 2M9 2.5h6" stroke="${O}" stroke-width="2" stroke-linecap="round" fill="none"/>`,
  stage: `<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="${G}" stroke-width="1.8"/><path d="M15.5 15.5L21 21" stroke="${G}" stroke-width="2" stroke-linecap="round"/><path d="M7.5 10.5h6M11 8l2.5 2.5L11 13" stroke="${O}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  caution: `<path d="M12 3l10 17H2z" fill="none" stroke="${G}" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 9.5v5" stroke="${O}" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.2" r="1.3" fill="${O}"/>`,
};
const ALERTS = {
  matchalert: { art: 'siren', title: 'Match alert', sub: 'We need to change something', warn: true },
  'uptime-down': { art: 'down', title: 'Bot is down', sub: 'Something stopped answering', warn: true },
  'uptime-up': { art: 'up', title: 'Back to normal', sub: 'Everything is answering again' },
  eventcancelled: { art: 'cancel', title: 'Cancelled', sub: 'This session is off' },
  eventsoon: { art: 'clock', title: 'Starts in 30', sub: 'Get ready · check in now', warn: true },
  trialstage: { art: 'stage', title: 'Trial update', sub: 'A trial moved to a new stage' },
  caution: { art: 'caution', title: 'Caution', sub: 'A player needs a second look', warn: true },
};
export function alertPicture(key) {
  const a = ALERTS[key];
  const tone = a.warn ? 'repeating-linear-gradient(135deg,#e8651a 0 22px,#0a0705 22px 44px)' : 'repeating-linear-gradient(135deg,#5a6578 0 22px,#0a0705 22px 44px)';
  return page(`${BANNER_CSS}.bn{padding-right:330px}.bn p{white-space:nowrap;font-size:24px;letter-spacing:.18em}.brand{display:none}.hz{position:absolute;left:0;right:0;height:16px;background:${tone}}.wm{position:absolute;right:64px;top:50%;width:200px;height:200px;transform:translateY(-50%);object-fit:contain;filter:drop-shadow(0 6px 30px rgba(232,101,26,.5))}`,
    `<div class="hz" style="top:0"></div><div class="hz" style="bottom:0"></div><div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 24 24">${ALERT_ART[a.art]}</svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold" style="white-space:nowrap;font-size:${a.title.length <= 12 ? 104 : 88}px">${esc(a.title)}</h1><p>${esc(a.sub)}</p></div></div>${crestUri() ? `<img class="wm" src="${crestUri()}">` : ''}`);
}
for (const k of Object.keys(ALERTS)) BANNERS[k] = () => alertPicture(k);
// ---------- private-reply pictures (section 5): one drawn picture per stat insight, /me and Club Intelligence ----------
// Same family look as the alert pictures (stripes, big line icon, crest) plus a small label saying who can see it: "Only you" for a private
// reply, "Staff only" for Club Intelligence, "Club" for the public /insight. Icons reuse ICONS; the crest comes from phoenix/overlay.
const PRIVATE = {
  'insight-club': { art: 'chart', title: 'Club form', sub: 'What the numbers say', tag: 'Club' },
  'insight-match': { art: 'pitch', title: 'Latest match', sub: 'The one that just finished', tag: 'Club' },
  'insight-last5': { art: 'calendar', title: 'Last five', sub: 'How the run is going', tag: 'Club' },
  'insight-goals': { art: 'ball', title: 'Goal leaders', sub: 'Who is putting them away', tag: 'Club' },
  'insight-assists': { art: 'hand', title: 'Assist leaders', sub: 'Who is setting them up', tag: 'Club' },
  'insight-rating': { art: 'medal', title: 'Top rated', sub: 'Form on the pitch', tag: 'Club' },
  'insight-motm': { art: 'trophy', title: 'Man of the match', sub: 'Who keeps winning it', tag: 'Club' },
  'me-claim': { art: 'id', title: 'Claim your player', sub: 'Link your card to the squad', tag: 'Only you' },
  'me-hidden': { art: 'search', title: 'Card not found', sub: 'Waiting for the next data refresh', tag: 'Only you' },
  intel: { art: 'crystal', title: 'Club Intelligence', sub: 'Server, site and team · scores and advice', tag: 'Staff only', calm: true },
};
const taggedPicture = (a) => {
  const tone = a.calm ? 'repeating-linear-gradient(135deg,#5a6578 0 22px,#0a0705 22px 44px)' : 'repeating-linear-gradient(135deg,#e8651a 0 22px,#0a0705 22px 44px)';
  return page(`${BANNER_CSS}.bn{padding-right:330px}.bn p{white-space:nowrap;font-size:24px;letter-spacing:.18em}.brand{display:none}.hz{position:absolute;left:0;right:0;height:16px;background:${tone}}.wm{position:absolute;right:64px;top:50%;width:200px;height:200px;transform:translateY(-50%);object-fit:contain;filter:drop-shadow(0 6px 30px rgba(232,101,26,.5))}.tag{position:absolute;left:56px;bottom:34px;padding:6px 18px;border:2px solid #e8651a;border-radius:99px;font:700 20px/1 Oswald;letter-spacing:.2em;text-transform:uppercase;color:#e8651a;background:#0a0705}`,
    `<div class="hz" style="top:0"></div><div class="hz" style="bottom:0"></div><div class="bn"><svg class="art" width="170" height="170" viewBox="0 0 24 24">${ICONS[a.art] ?? ALERT_ART[a.art] ?? ICONS.flame}</svg>
<div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold" style="white-space:nowrap;font-size:${a.title.length <= 12 ? 104 : a.title.length <= 16 ? 88 : 72}px">${esc(a.title)}</h1><p>${esc(a.sub)}</p></div></div><div class="tag">${esc(a.tag)}</div>${crestUri() ? `<img class="wm" src="${crestUri()}">` : ''}`);
};
export const privatePicture = (key) => taggedPicture(PRIVATE[key]);
for (const k of Object.keys(PRIVATE)) BANNERS[k] = () => privatePicture(k);
// ---------- automated-post pictures (section 6): one drawn picture per public post, same look as the private pictures ----------
// The tag says what kind of post it is. Posts keep their own pings; the picture only sits under the header (bot/ui.js picture()).
export const POSTS = {
  'post-live': { art: 'antenna', title: 'We are live', sub: 'The club is on air right now', tag: 'On air' },
  'post-memberlive': { art: 'antenna', title: 'Member live', sub: 'One of ours just went on air', tag: 'On air' },
  'post-hype': { art: 'flame', title: 'Match hype', sub: 'The result, the scorers, the moment', tag: 'Full time' },
  'post-awards': { art: 'trophy', title: 'Weekly awards', sub: 'Voted by the squad', tag: 'Winners' },
  'post-hotw': { art: 'film', title: 'Highlight of the week', sub: 'The clip the squad voted for', tag: 'Clip' },
  'post-birthday': { art: 'cake', title: 'Happy birthday', sub: 'From everyone at the club', tag: 'Today' },
  'post-welcome': { art: 'door', title: 'Welcome', sub: 'Glad you are here', tag: 'New member' },
  'post-patch': { art: 'doc', title: 'Patch notes', sub: 'What changed in the game', tag: 'EA update' },
  'post-media': { art: 'disk', title: 'Storage guard', sub: 'Old feed files were cleared', tag: 'Owner only', calm: true },
  'post-voice': { art: 'mic', title: 'Quote of the match', sub: 'Best line from voice chat', tag: 'Voice' },
  'post-burner': { art: 'flame', title: 'Burner report', sub: 'Who we are up against', tag: 'Tracker' },
  'post-play': { art: 'board', title: 'New play', sub: 'Learn it, then run it', tag: 'Tactics' },
  'post-squad': { art: 'people', title: 'Rush squads', sub: 'Who plays with who', tag: 'Rush' },
  'post-doc': { art: 'horn', title: 'Club announcement', sub: 'Read it, then get on with it', tag: 'Club' },
};
export const postPicture = (key) => taggedPicture(POSTS[key]);
for (const k of Object.keys(POSTS)) BANNERS[k] = () => postPicture(k);
// ---------- slash-reply pictures (section 7): one drawn picture per command result, plus the three states every command shares ----------
// The tag says who sees it ("Only you", "Managers", "Match night" ...). Same look as the post pictures; `calm` = steel stripes for staff, empty and error states.
export const SLASH = {
  'cmd-locked': { art: 'shield', title: 'Not available', sub: 'Switched off, or not for your role', tag: 'Only you', calm: true },
  'cmd-problem': { art: 'pulse', title: 'Check and try again', sub: 'Nothing was changed', tag: 'Only you', calm: true },
  'cmd-empty': { art: 'inbox', title: 'Nothing here yet', sub: 'It will show up when there is something', tag: 'Only you', calm: true },
  'cmd-lineup': { art: 'pitch', title: 'Line-up', sub: 'Who starts, who is on the bench', tag: 'Match night' },
  'cmd-lineup-none': { art: 'pitch', title: 'No line-up yet', sub: 'Managers publish it before kick-off', tag: 'Match night', calm: true },
  'cmd-host-done': { art: 'calendar', title: 'Session scheduled', sub: 'Posted with sign-up buttons', tag: 'Managers' },
  'cmd-host-ask': { art: 'calendar', title: 'One thing to fix', sub: 'The time, the zone or the channel', tag: 'Managers', calm: true },
  'cmd-matchday-create': { art: 'calendar', title: 'Match day set up', sub: 'Sign-ups are open', tag: 'Managers' },
  'cmd-matchday-in': { art: 'ball', title: 'You are on', sub: 'Checked in for match day', tag: 'Only you' },
  'cmd-matchday-none': { art: 'calendar', title: 'Nothing scheduled', sub: 'No match day is set yet', tag: 'Match night', calm: true },
  'cmd-lfg-post': { art: 'hand', title: 'Available for Rush', sub: 'Tap I\u2019m in to join', tag: 'Rush' },
  'cmd-lfg-list': { art: 'people', title: 'Who is free', sub: 'Open Rush calls right now', tag: 'Rush' },
  'cmd-lfg-off': { art: 'hand', title: 'Call taken down', sub: 'Your availability is off', tag: 'Only you', calm: true },
  'cmd-trial': { art: 'search', title: 'Trial cards', sub: 'Open cards, newest first', tag: 'Staff only', calm: true },
  'cmd-feedback-sent': { art: 'chat', title: 'Sent anonymously', sub: 'They will never see who sent it', tag: 'Only you' },
  'cmd-suggest-sent': { art: 'bulb', title: 'On the board', sub: 'Vote it up in the Squad Hub', tag: 'Only you' },
  'cmd-share-sent': { art: 'spark', title: 'Sent to the managers', sub: 'It shows up once approved', tag: 'Only you' },
  'cmd-discoveries': { art: 'spark', title: 'Waiting for you', sub: 'Approve or reject each one', tag: 'Staff only', calm: true },
  'cmd-wheel-error': { art: 'dice', title: 'Wheel not ready', sub: 'Give it at least two options', tag: 'Only you', calm: true },
  'cmd-tag-post': { art: 'book', title: 'Saved answer', sub: 'The club\u2019s ready-made reply', tag: 'Club' },
  'cmd-tag-list': { art: 'book', title: 'Saved answers', sub: 'Post one with /tag', tag: 'Only you', calm: true },
  'cmd-tag-saved': { art: 'book', title: 'Tag saved', sub: 'Anyone can post it now', tag: 'Managers' },
  'cmd-remind-set': { art: 'bell', title: 'Reminder set', sub: 'We will ping you when it is due', tag: 'Only you' },
  'cmd-remind-list': { art: 'bell', title: 'Your reminders', sub: 'Waiting to go off', tag: 'Only you', calm: true },
  'cmd-setup-done': { art: 'gear', title: 'Setup saved', sub: 'Same setting as the Boardroom', tag: 'Managers' },
  'cmd-announce-sent': { art: 'horn', title: 'Announcement sent', sub: 'Squad Hub bell and Discord DM', tag: 'Managers' },
};
export const slashPicture = (key) => taggedPicture(SLASH[key]);
for (const k of Object.keys(SLASH)) BANNERS[k] = () => slashPicture(k);
// ---------- DM pictures (section 8): one drawn picture per notification type (bot/notify.js TYPES), same look as the post pictures ----------
// Types of one kind share a group (personal, social, club, rush, tactics, warning, staff) and the stripe tone, but each has its own title, icon and tag.
// The tag says why you got it: "Only you" for your own results, "Managers" for staff to-dos, "Warning" for moderation. Art for caution and trial
// stage comes from the alert pictures (ALERT_ART), storage reuses the storage-guard disk; nothing is redrawn.
export const DMS = {
  'dm-announce': { art: 'horn', title: 'Announcement', sub: 'From the managers, to the whole club', tag: 'Club news' },
  'dm-claim': { art: 'id', title: 'Claim decision', sub: 'Your player card request', tag: 'Only you' },
  'dm-trial': { art: 'search', title: 'Scouting tip', sub: 'Someone is looking at a trialist', tag: 'Only you' },
  'dm-trialstage': { art: 'stage', title: 'Trial update', sub: 'A trial moved to a new stage', tag: 'Trials' },
  'dm-rush': { art: 'bolt', title: 'Rush result', sub: 'Your Rush game is in', tag: 'Only you' },
  'dm-lfg': { art: 'hand', title: 'Rush call', sub: 'Someone is free to play', tag: 'Rush' },
  'dm-badge': { art: 'medal', title: 'Badge earned', sub: 'A new one for your locker', tag: 'Only you' },
  'dm-request': { art: 'doc', title: 'Request update', sub: 'Your club or privacy request', tag: 'Only you' },
  'dm-idea': { art: 'bulb', title: 'Idea reply', sub: 'The club answered your suggestion', tag: 'Only you' },
  'dm-event': { art: 'calendar', title: 'Session update', sub: 'A new event, change or report', tag: 'Match night' },
  'dm-award': { art: 'trophy', title: 'Weekly awards', sub: 'The votes are counted', tag: 'Winners' },
  'dm-feedback': { art: 'chat', title: 'Feedback for you', sub: 'Sent anonymously by a teammate', tag: 'Only you' },
  'dm-predict': { art: 'crystal', title: 'Prediction points', sub: 'Your calls just paid off', tag: 'Only you' },
  'dm-points': { art: 'medal', title: 'Your points', sub: 'This week and what you can spend', tag: 'Only you' },
  'dm-game': { art: 'pad', title: 'Game update', sub: 'New max level or rules', tag: 'EA update' },
  'dm-mention': { art: 'people', title: 'You were mentioned', sub: 'Someone tagged you in the Hub', tag: 'Social' },
  'dm-message': { art: 'inbox', title: 'New message', sub: 'A DM or group chat in the Hub', tag: 'Social' },
  'dm-feed': { art: 'board', title: 'Feed activity', sub: 'Comments, replies and reactions', tag: 'Social' },
  'dm-storage': { art: 'disk', title: 'Storage guard', sub: 'Old feed files were cleared', tag: 'Owner only', calm: true },
  'dm-queue': { art: 'shield', title: 'Manager to-do', sub: 'Something is waiting for review', tag: 'Managers', calm: true },
  'dm-moderation': { art: 'down', title: 'Manager warning', sub: 'Read it and act on it', tag: 'Warning' },
  'dm-play': { art: 'pitch', title: 'New play', sub: 'Assigned to you to learn', tag: 'Tactics' },
  'dm-card': { art: 'player', title: 'Card decision', sub: 'Your Card Studio request', tag: 'Only you' },
  'dm-wave': { art: 'spark', title: 'Wave', sub: 'A teammate said hello', tag: 'Social' },
  'dm-remind': { art: 'bell', title: 'Reminder', sub: 'A nudge from the club', tag: 'Only you' },
  'dm-caution': { art: 'caution', title: 'Caution', sub: 'A player needs a second look', tag: 'Warning' },
  'dm-live': { art: 'antenna', title: 'We are live', sub: 'The club just went on air', tag: 'On air' },
  'dm-test': { art: 'pulse', title: 'Test alert', sub: 'Your DMs are working', tag: 'Test', calm: true },
};
export const dmPicture = (key) => taggedPicture(DMS[key]);
for (const k of Object.keys(DMS)) BANNERS[k] = () => dmPicture(k);
// ---------- notice pictures (section 9): a compact strip for button, menu and form replies and every private notice ----------
// One table for the nine notice kinds (bot/banners.js NOTICE_KINDS says which kind a reply is). The strip is 150 px tall, not a full poster: a coloured
// edge for the tone, a line icon, the title, one line on what to do, and the Phoenix crest. The words that name a person, channel or time stay in the message text.
const NOTICE_ART = {
  ok: `<circle cx="12" cy="12" r="9" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M7.5 12.5l3 3 6-7" stroke="${O}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  info: `<circle cx="12" cy="12" r="9" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M12 11v6" stroke="${O}" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.4" fill="${O}"/>`,
  lock: `<rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="none" stroke="${G}" stroke-width="1.6"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="15.5" r="1.6" fill="${O}"/>`,
  hourglass: `<path d="M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" fill="none" stroke="${G}" stroke-width="1.6" stroke-linecap="round"/><path d="M9.5 18.5h5L12 16z" fill="${O}"/>`,
};
export const NOTICES = {
  'notice-success': { art: ALERT_ART.up, title: 'Done', sub: 'That went through', tone: 'win' },
  'notice-info': { art: NOTICE_ART.info, title: 'Good to know', sub: 'Nothing for you to do', tone: 'steel' },
  'notice-warning': { art: ALERT_ART.caution, title: 'Heads up', sub: 'Read this before you go on', tone: 'warn' },
  'notice-error': { art: ALERT_ART.down, title: 'That did not work', sub: 'Nothing was changed', tone: 'loss' },
  'notice-locked': { art: NOTICE_ART.lock, title: 'Not available', sub: 'Switched off, or not for your role', tone: 'steel' },
  'notice-empty': { art: ICONS.inbox, title: 'Nothing here yet', sub: 'It will show up when there is something', tone: 'steel' },
  'notice-expired': { art: ALERT_ART.clock, title: 'Too late', sub: 'This one has closed or expired', tone: 'steel' },
  'notice-cooldown': { art: NOTICE_ART.hourglass, title: 'Slow down', sub: 'Wait a moment, then try again', tone: 'warn' },
  'notice-notconfigured': { art: ICONS.gear, title: 'Not set up yet', sub: 'A manager sets this in the Boardroom', tone: 'warn' },
};
const NOTICE_EDGE = { win: '#4be08a', loss: '#ff7d72', warn: '#e8651a', steel: '#6c7890' };
export function noticePicture(key) {
  const n = NOTICES[key];
  const edge = NOTICE_EDGE[n.tone] ?? NOTICE_EDGE.steel;
  return page(`body{height:150px}.ns{position:absolute;inset:0;display:flex;align-items:center;gap:34px;padding:0 200px 0 62px}.ns:before{content:"";position:absolute;left:0;top:0;bottom:0;width:18px;background:${edge}}.ns svg{flex:none}.ns h1{font:700 62px/1 Oswald;text-transform:uppercase;letter-spacing:.03em;white-space:nowrap;text-shadow:0 6px 30px rgba(232,101,26,.5)}.ns p{margin-top:8px;font:600 22px Inter;letter-spacing:.14em;text-transform:uppercase;color:var(--soft);white-space:nowrap}.ns .eyebrow{font-size:16px;margin-bottom:4px}.wm{position:absolute;right:46px;top:50%;width:104px;height:104px;transform:translateY(-50%);object-fit:contain;filter:drop-shadow(0 6px 22px rgba(232,101,26,.5))}.brand{display:none}`,
    `<div class="ns"><svg width="92" height="92" viewBox="0 0 24 24">${n.art}</svg><div><div class="eyebrow">${esc(SITE)}</div><h1 class="gold">${esc(n.title)}</h1><p>${esc(n.sub)}</p></div></div>${crestUri() ? `<img class="wm" src="${crestUri()}">` : ''}`);
}
for (const k of Object.keys(NOTICES)) BANNERS[k] = () => noticePicture(k);
for (const [name, spec] of Object.entries(BANNER_SPEC)) BANNERS[name] ??= () => familyBanner(spec);

// ---------- posters: help (one per bot + the hub) and the Rush queue "how it works" ----------
// Same look as the family banners (gold line icon, orange accent, crest) but taller: they carry content. Command lists come from the live
// command definitions (bot/help.js helpPosterModel), so the poster cannot drift from what Discord shows.
const posterHead = (icon, eyebrow, title, sub) => `<div class="ph"><svg width="120" height="120" viewBox="0 0 24 24">${ICONS[icon] ?? ICONS.flame}</svg><div><div class="eyebrow">${esc(eyebrow)}</div><h1 class="gold">${esc(title)}</h1><p>${esc(sub)}</p></div>${crestUri() ? `<img class="wm" src="${crestUri()}">` : ''}</div>`;
const POSTER_CSS = '.ph{display:flex;align-items:center;gap:34px;padding:38px 56px 26px;border-bottom:2px solid var(--line);position:relative}.ph h1{font:700 74px/1 Oswald;text-transform:uppercase;letter-spacing:.03em;white-space:nowrap}.ph p{margin-top:8px;font:600 24px/1.3 Inter;color:var(--soft);max-width:690px}.ph .wm{position:absolute;right:56px;top:50%;width:150px;height:150px;transform:translateY(-50%);object-fit:contain;filter:drop-shadow(0 12px 26px rgba(0,0,0,.6))}';
function helpPoster(key) {
  const m = helpPosterModel(key);
  // two columns; a description over ~44 characters wraps to a second line, which makes its row taller
  let h = 0;
  for (let k = 0; k < m.cmds.length; k += 2) h += (m.cmds.slice(k, k + 2).some((c) => c.desc.length > 44) ? 104 : 84) + 10;
  const chip = (w) => (w && w !== 'Everyone' ? `<i class="ch">${esc(w)}</i>` : '');
  return page(`body{height:${190 + 60 + h}px}${POSTER_CSS}
.g{display:grid;grid-template-columns:1fr 1fr;gap:10px 22px;padding:24px 56px 0}.c{display:grid;gap:2px;padding:10px 16px 10px 20px;border-radius:14px;background:linear-gradient(90deg,rgba(255,255,255,.05),transparent);border-left:5px solid var(--red);min-height:74px}
.c b{font:600 28px/1.1 Oswald;letter-spacing:.04em;color:#fff}.c span{font:500 21px/1.25 Inter;color:#cfd8e8}.ch{font:800 15px Inter;letter-spacing:.14em;text-transform:uppercase;font-style:normal;color:#2d1f06;background:var(--g2);border-radius:999px;padding:2px 10px;margin-left:12px;vertical-align:3px}`,
  `${posterHead(HELP_ICON[key] ?? 'flame', `${SITE} · help`, m.label, m.blurb)}<div class="g">${m.cmds.map((c) => `<div class="c"><b>${esc(c.name)}${chip(c.who)}</b><span>${esc(c.desc)}</span></div>`).join('')}</div>`);
}
const QSTEPS = [['1', 'Join queue', 'The captain taps it. The crew is saved after the first time.', 'people'], ['2', 'Green light', 'Front of the line gets a ping: you are up, start searching.', 'bolt'],
  ['3', 'Search in EA', 'Tap Searching now. Only one group searches at a time.', 'search'], ['4', 'Match found', 'Next group gets the green light. Match failed? You go next in line.', 'trophy']];
const queuePoster = () => page(`body{height:560px}${POSTER_CSS}
.s{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;padding:30px 56px 0}.k{position:relative;padding:22px 20px 20px;border-radius:18px;background:linear-gradient(180deg,#1a110c,#0c0805);border:1px solid var(--line2)}
.k .n{position:absolute;top:-16px;left:18px;width:44px;height:44px;border-radius:50%;background:var(--red);color:#fff;font:700 28px/44px Oswald;text-align:center}.k b{display:block;margin-top:14px;font:600 32px/1.1 Oswald;letter-spacing:.04em;text-transform:uppercase}.k span{display:block;margin-top:8px;font:500 22px/1.3 Inter;color:#cfd8e8}.k svg{margin-top:4px}
.f{margin:30px 56px 0;font:600 23px/1.4 Inter;color:var(--soft);text-align:center}.f b{color:var(--g2)}`,
  `${posterHead('people', `${SITE} · Rush`, 'Rush queue', 'One group searches at a time, in click order')}<div class="s">${QSTEPS.map(([n, t, d, ic]) => `<div class="k"><div class="n">${n}</div><svg width="64" height="64" viewBox="0 0 24 24">${ICONS[ic]}</svg><b>${t}</b><span>${d}</span></div>`).join('')}</div>
<div class="f">Lobbies take turns so <b>Phoenix never queues against Phoenix</b>. Captain presses the buttons, the crew waits for the ping.</div>`);
for (const k of HELP_POSTER_KEYS) BANNERS[`help-${k}`] = () => helpPoster(k);
BANNERS.queueflow = queuePoster;

// review / picture: (matchId) → the match review model or merged-picture model (scripts/lib/matchreview.mjs, matchpicture.mjs), or null;
// given only by the real build, for the newest few matches.
const REVIEW_MATCHES = 3;
export function cardJobs(club, players, { matches = 10, review = null, picture = null, intel = null } = {}) {
  const intelByKey = intel ?? new Map(), squadIntel = [...intelByKey.values()].map((x) => x.perApp ?? {}); // players' decoded event summaries (player card)
  const jobs = [];
  for (const [i, m] of (club.matches ?? []).slice(0, matches).entries()) {
    const model = review && i < REVIEW_MATCHES ? review(m.id) : null;
    const pic = picture && i < REVIEW_MATCHES ? picture(m.id) : null;
    if (pic) jobs.push({ key: ['match', m.id, 'picture'], file: `picture-${m.id}-${hash([pic.model, club.name, club.crest, m.oppCrest, [...pic.faces.keys()]])}.png`, html: () => matchPicture({ ...pic.model, oppCrest: m.oppCrest }, club, pic.faces) });
    if (pic) jobs.push({ key: ['match', m.id, 'pitch'], file: `pitch-${m.id}-${hash([pic.model, club.name, club.crest, [...pic.faces.keys()]])}.png`, html: () => matchPicture({ ...pic.model, oppCrest: m.oppCrest }, club, pic.faces, 'pitch') });
    if (model) jobs.push({ key: ['match', m.id, 'review'], file: `review-${m.id}-${hash([model, club.name, club.crest, pic?.model ?? null])}.png`, html: () => reviewCard(model, club, pic?.model ?? null, pic?.faces) });
    jobs.push({ key: ['match', m.id, 'score'], file: `score-${m.id}-${hash([m, club.name, club.crest])}.png`, html: () => scoreCard(m, club) });
    if (m.ps?.length) jobs.push({ key: ['match', m.id, 'field'], file: `field-${m.id}-${hash(m.ps)}.png`, html: () => fieldCard(m) });
    if (i < REVIEW_MATCHES) for (const line of m.ps ?? []) { const p = players.find((x) => x.k === line.k); if (p?.home) jobs.push({ key: ['match', m.id, 'pm', p.k], file: `pm-${m.id}-${p.k}-${hash([line, m.res, m.gf, m.ga, m.opp, club.name, club.crest, p.s, p.i, (p.tr ?? []).slice(-10), p.b])}.png`, html: () => playerMatchCard(m, line, p, club) }); }
    if (m.ps?.length) jobs.push({ key: ['match', m.id, 'box'], file: `box-${m.id}-${hash([m.ps, m.gf, m.ga, m.opp])}.png`, html: () => boxScoreCard(m, club) });
  }
  for (const p of players.filter((x) => x.home && x.s?.gp)) {
    jobs.push({ key: ['player', p.k], file: `player-${p.k}-${hash([p.n, p.pos, p.ovr, p.s, p.sc, (p.tr ?? []).slice(-10), intelByKey.get(p.k) ?? null])}.png`, html: () => playerCard(p, intelByKey.get(p.k) ?? null, squadIntel) });
  }
  // /compare: every pair among the busiest home players (the bot can't draw on the fly, so the likely pairs are made ahead)
  const regulars = players.filter((x) => x.home && x.s?.gp).sort((a, b) => b.s.gp - a.s.gp).slice(0, COMPARE_PAIRS);
  for (let i = 0; i < regulars.length; i++) for (let j = i + 1; j < regulars.length; j++) {
    const [a, b] = [regulars[i], regulars[j]].sort((x, y) => (x.k < y.k ? -1 : 1));
    jobs.push({ key: ['compare', a.k, b.k], file: `cmp-${a.k}-${b.k}-${hash([a.n, a.pos, a.ovr, a.s, a.i, b.n, b.pos, b.ovr, b.s, b.i, club.crest])}.png`, html: () => compareCard(a, b, club) });
  }
  for (const stat of Object.keys(TOP_STATS)) {
    const rows = topRows(players, stat).map(([p, v]) => [p.n, p.pos, p.s, v]);
    jobs.push({ key: ['top', stat], file: `top-${stat}-${hash([rows, club.name, club.crest])}.png`, html: () => tableCard(players, stat, club) });
  }
  jobs.push(...eventJobs());
  for (const [name, html] of Object.entries(BANNERS)) jobs.push({ key: ['banner', name], file: `banner-${name}.png`, html });
  jobs.push({ key: ['club'], file: `club-${hash([club.name, club.crest, club.division, club.gp, club.w, club.d, club.l, club.gf, club.ga, club.form, clubInsight(club)])}.png`, html: () => clubCard(club, clubInsight(club)) });
  for (const n of RESULT_COUNTS) jobs.push({ key: ['results', String(n)], file: `results-${n}-${hash([(club.matches ?? []).slice(0, n), club.name, club.crest])}.png`, html: () => resultsCard(club, n) });
  return jobs;
}
const setIn = (o, key, v) => { let x = o; key.slice(0, -1).forEach((k) => (x = x[k] ??= {})); x[key.at(-1)] = v; };

// Crests are fetched once and inlined, so a slow image host can't stall Chrome; a crest that fails falls back to the shield.
async function inlineCrests(club, siteDir) {
  const cache = new Map();
  const local = (url) => {
    const rel = club.url && url?.startsWith(club.url) ? url.slice(club.url.length) : null;
    const f = rel && path.join(siteDir, rel);
    return f && fs.existsSync(f) ? `data:image/png;base64,${fs.readFileSync(f).toString('base64')}` : null;
  };
  const get = async (url) => {
    if (!url) return url;
    if (!cache.has(url)) {
      cache.set(url, local(url) ?? await fetch(url, { signal: AbortSignal.timeout(5000) })
        .then(async (r) => (r.ok ? `data:${r.headers.get('content-type') || 'image/png'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}` : null))
        .catch(() => null));
    }
    return cache.get(url);
  };
  // Our own crest is always the Phoenix crest from the overlay (single source), never whatever an older site build left in site/assets.
  const own = path.join(ROOT, 'phoenix/overlay/crest-sm.png');
  club.crest = fs.existsSync(own) ? `data:image/png;base64,${fs.readFileSync(own).toString('base64')}` : (await get(club.crest) ?? club.crest);
  for (const m of club.matches ?? []) m.oppCrest = await get(m.oppCrest);
}

async function main() {
  const siteDir = path.join(ROOT, 'site');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(siteDir, 'api', f), 'utf8'));
  const club = read('club.json'), players = read('players.json');
  const outDir = path.join(siteDir, 'cards');
  fs.mkdirSync(outDir, { recursive: true });
  const publicClub = { ...club }; // the manifest keeps real URLs; only the drawn copy gets inlined crests
  const drawClub = structuredClone(club);
  await inlineCrests(drawClub, siteDir);
  const config = loadConfig(), homeId = String(config.homeClubId), hide = new Set((config.hiddenPlayers ?? []).map((h) => String(h).toLowerCase()));
  const rawDir = path.join(ROOT, 'data/matches');
  const rawOf = (id) => { try { return JSON.parse(fs.readFileSync(path.join(rawDir, `${id}.json`), 'utf8')); } catch { return null; } };
  // Phoenix plays under several of our clubs: each match is read from the club it was fetched for (club.json match.src), the home club otherwise.
  const srcOf = new Map(drawClub.matches.map((cm) => [cm.id, String(cm.src ?? homeId)]));
  const review = (id) => {
    const raw = rawOf(id);
    if (!raw) return null;
    const us = srcOf.get(id) ?? homeId;
    try { return buildReview(raw, us, { history: loadHistory(rawDir, us, +raw.timestamp), hide }); } catch { return null; }
  };
  // The merged match picture: faces come from the Worker once for the newest matches, then every picture reads them from memory.
  const models = new Map(drawClub.matches.slice(0, REVIEW_MATCHES).map((cm) => [cm.id, rawOf(cm.id)]).filter(([, raw]) => raw).map(([id, raw]) => [id, buildMatchPicture(raw, srcOf.get(id) ?? homeId, { hide })]).filter(([, mp]) => mp));
  const faces = await fetchPlayerFaces(config, [...models.values()].flatMap((mp) => mp.players.map((p) => p.k)));
  // Per-player event summaries over every archived match that carries counters (the player card's intelligence band; none for friendlies).
  const intel = (() => {
    const own = new Set(players.filter((p) => p.home).map((p) => String(p.k))), evs = new Map();
    for (const f of fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter((x) => x.endsWith('.json')) : []) {
      let m; try { m = JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8')); } catch { continue; }
      for (const side of Object.values(m.players ?? {})) for (const [pid, pl] of Object.entries(side)) if (own.has(String(pid)) && pl.evraw) (evs.get(String(pid)) ?? evs.set(String(pid), []).get(String(pid))).push(decodeEvents(pl.evraw));
    }
    return new Map([...evs].map(([k, list]) => [k, summarize(list)]).filter(([, v]) => v));
  })();
  const picture = (id) => (models.has(id) ? { model: models.get(id), faces: new Map([...faces].filter(([k]) => models.get(id).players.some((p) => p.k === k))) } : null);
  const jobs = cardJobs(drawClub, players, { review, picture, intel });
  const { launchChrome } = await import('./lib/chrome.mjs');
  const chrome = await launchChrome();
  const manifest = { v: TEMPLATE_VERSION, at: Date.now(), base: `${(publicClub.url || '').replace(/\/?$/, '/')}cards/` };
  const t0 = Date.now();
  let drawn = 0;
  try {
    for (const j of jobs) {
      try {
        const html = j.html();
        if (process.argv.includes('--html')) fs.writeFileSync(path.join(outDir, j.file.replace(/\.png$/, '.html')), html);
        const png = await chrome.shot(html, /^picture-/.test(j.file) ? POST.BOARD_W : W);
        if (/^(pitch|review)-/.test(j.file) && png.readUInt32BE(20) !== POST.H) console.log(`::warning title=Post picture size::${j.file} is ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}, not ${/^picture-/.test(j.file) ? POST.BOARD_W : POST.W}x${POST.H}: content too long for the shared canvas`);
        fs.writeFileSync(path.join(outDir, j.file), png);
        setIn(manifest, j.key, j.file);
        drawn++;
      } catch (e) { console.log(`::warning title=Card failed::${j.file}: ${e.message}`); }
    }
  } finally { await chrome.close(); }
  fs.writeFileSync(path.join(siteDir, 'api', 'cards.json'), JSON.stringify(manifest));
  console.log(`✔ cards  ${drawn}/${jobs.length} drawn in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (!drawn) throw new Error('No card was drawn: the manifest lists nothing');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
