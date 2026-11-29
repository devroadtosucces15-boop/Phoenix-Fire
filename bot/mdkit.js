// Matchday design kit: the owner-approved look for every matchday output (2026-11-29; LIBRARY/DESIGN.md → "Matchday look").
// One gold panel per message, framed by thin transparent picture strips that always span the panel's full width:
//
//   header strip   ◆ CLUB · MATCHDAY ............ KIND  (● STAGE pill)
//   body           real text (headings, bold facts, one icon per line), pictures
//   section strip  ── ◆  SQUAD CONTROLS  ◆ ──   (one per group of buttons)
//   button grid    gridRows(): each row padded to span the panel the same way on every phone
//   footer strip   ◆ CLUB · MOTTO ............ DETAIL
//
// The strips are served by the Worker itself (GET /strip.png?…, drawn on first request, then cached), so builders stay
// synchronous and need no upload. Without PUBLIC_URL every strip falls back to the same content as text.
import { text, sep, cards, gridRows, IS_V2, EPHEMERAL } from './ui.js';
import { orgName, orgMotto } from './orgconfig.js';

export const MD_ACCENT = 0xf59e0b;
export const STRIP_V = '1'; // bump when dividerSvg changes so Discord fetches the new pictures
export const TONES = { gold: '#e3a21a', green: '#22c55e', coral: '#ff7d72', grey: '#8b95a8', blurple: '#7c86ff' };
const STYLES = ['rule', 'label', 'ornament', 'footer', 'header'];
const clean = (s, n) => String(s ?? '').replace(/[^\p{L}\p{N} .,'·&+\-/!?()#:]/gu, '').replace(/\s+/g, ' ').trim().slice(0, n);
const base = (env) => String(env?.PUBLIC_URL || '').replace(/\/?$/, '');

export function stripUrl(env, { style = 'rule', label, right, stage, tone } = {}) {
  if (!base(env) || !STYLES.includes(style)) return null;
  const q = new URLSearchParams({ v: STRIP_V, s: style });
  if (style === 'header' || style === 'footer') q.set('org', clean(orgName(env).toUpperCase(), 22));
  if (style === 'footer') q.set('motto', clean(orgMotto(env).toUpperCase(), 28));
  if (label) q.set('label', clean(label, 28));
  if (right) q.set('right', clean(right, 34));
  if (stage) q.set('stage', clean(stage, 18));
  if (tone && TONES[tone]) q.set('tone', tone);
  return `${base(env)}/strip.png?${q}`;
}

// The parameters a /strip.png request may carry, checked again on the way in (the URL is public).
export function stripArgs(params) {
  const style = STYLES.includes(params.get('s')) ? params.get('s') : 'rule';
  return {
    style,
    label: clean(params.get('label'), 28),
    right: clean(params.get('right'), 34),
    stage: clean(params.get('stage'), 18),
    stageColor: TONES[params.get('tone')] ?? TONES.gold,
    org: clean(params.get('org'), 22) || 'CLUB',
    motto: clean(params.get('motto'), 28),
  };
}

// GET /strip.png → transparent PNG strip. Cached at the edge for a year (the URL carries STRIP_V and every input).
export async function serveStrip(request, ctx) {
  const cache = globalThis.caches?.default;
  const hit = cache ? await cache.match(request) : null;
  if (hit) return hit;
  const { dividerSvg } = await import('./hostgraphic.js');
  const { svgToPng } = await import('./svgpng.js');
  const png = await svgToPng(dividerSvg(stripArgs(new URL(request.url).searchParams)));
  const res = new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  if (cache) ctx?.waitUntil?.(cache.put(request, res.clone()));
  return res;
}

// ---- blocks ----
export function headerStrip(env, { kind = '', stage = '', tone = 'gold' } = {}) {
  const u = stripUrl(env, { style: 'header', right: kind, stage, tone });
  return u ? cards(u) : text(`-# ${orgName(env).toUpperCase()} · MATCHDAY${kind ? ` · ${kind.toUpperCase()}` : ''}${stage ? ` · **${stage.toUpperCase()}**` : ''}`);
}
export function sectionStrip(env, label) {
  const u = stripUrl(env, { style: label ? 'label' : 'ornament', label });
  return u ? [sep({ big: false, line: false }), cards(u)] : [sep({ big: true, line: true }), label ? text(`-# **${String(label).toUpperCase()}**`) : null];
}
export function footerStrip(env, right = '') {
  const u = stripUrl(env, { style: 'footer', right });
  return u ? [sep({ big: false, line: false }), cards(u)] : text(`-# ${orgName(env)} · ${orgMotto(env)}${right ? ` · ${right}` : ''}`);
}

// A whole matchday message in the house look. sections: [{ label, rows: [[button…], …] }] (rows go through gridRows).
// raw: true keeps a section's rows as given (already-built action rows, e.g. a user picker).
export function mdMessage(env, { kind = '', stage = '', tone = 'gold', body = [], sections = [], foot = '', ephemeral = true, accent = MD_ACCENT, ping = null, mentions = { parse: [] } } = {}) {
  const blocks = [
    headerStrip(env, { kind, stage, tone }),
    ...body,
    ...sections.flatMap((s) => [sectionStrip(env, s.label), s.raw ? s.rows : gridRows(s.rows)]),
    footerStrip(env, foot),
  ].flat(Infinity).filter(Boolean);
  return fitStrips({
    flags: IS_V2 | (ephemeral ? EPHEMERAL : 0),
    components: [ping ? text(ping) : null, { type: 17, accent_color: accent, components: blocks }].filter(Boolean),
    allowed_mentions: mentions,
  });
}

// The short private answer (saved, locked, not allowed…) in the same look: title line + one line on what happens next.
export function mdNotice(env, title, body = '', { kind = '', stage = '', tone = 'gold', sections = [], foot = 'Only you can see this' } = {}) {
  return mdMessage(env, { kind, stage, tone, body: [text(`### ${title}${body ? `\n${body}` : ''}`)], sections, foot });
}

// Puts an existing V2 message (older builders: check-in, Final XI) in the matchday frame: header strip first, footer strip
// last, inside its panel. Skipped when the strips would push the message past Discord's 40-component limit.
export const countComponents = (list) => (list ?? []).reduce((n, c) => n + 1 + countComponents(c.components) + (c.accessory ? 1 : 0), 0);
export function framed(env, msg, { kind = '', stage = '', tone = 'gold', foot = '' } = {}) {
  const panel = msg?.components?.find((c) => c.type === 17);
  if (!panel) return msg;
  const head = [headerStrip(env, { kind, stage, tone })].flat().filter(Boolean);
  const tail = [footerStrip(env, foot)].flat().filter(Boolean);
  if (countComponents(msg.components) + countComponents(head) + countComponents(tail) > 40) return msg;
  panel.components = [...head, ...panel.components, ...tail];
  return msg;
}

// Last-resort guard for any matchday message: past Discord's 40-component limit, drop the decorative strips (footer,
// then section strips, then the header) until it fits. The content and buttons always stay.
export function fitStrips(msg) {
  const panel = msg?.components?.find((c) => c.type === 17);
  if (!panel) return msg;
  const isStrip = (c) => c?.type === 12 && /\/strip\.png\?/.test(c.items?.[0]?.media?.url ?? '');
  for (const kind of ['footer', 'label', 'ornament', 'header']) {
    if (countComponents(msg.components) <= 40) break;
    for (let i = panel.components.length - 1; i >= 0 && countComponents(msg.components) > 40; i--) {
      const c = panel.components[i];
      if (isStrip(c) && c.items[0].media.url.includes(`s=${kind}`)) {
        const prev = panel.components[i - 1];
        panel.components.splice(prev?.type === 14 && !prev.divider ? i - 1 : i, prev?.type === 14 && !prev.divider ? 2 : 1);
      }
    }
  }
  return msg;
}
