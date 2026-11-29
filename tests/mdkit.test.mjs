// Matchday look (bot/mdkit.js, LIBRARY/DESIGN.md "Matchday look"): every matchday output is one gold panel framed by a
// header strip and a footer strip, with labelled strips over each group of buttons.
import assert from 'node:assert/strict';
import { stripUrl, stripArgs, mdMessage, mdNotice, framed, fitStrips, countComponents } from '../bot/mdkit.js';
import { positionPickerMessage, rescheduleMessage } from '../bot/hostflow.js';
import { eventMessage } from '../bot/events.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };
const env = { PUBLIC_URL: 'https://bot.example', SITE_URL: 'https://site.example/', FEATURES: JSON.stringify({ discordRsvp: 'members' }) };
const strips = (msg) => JSON.stringify(msg).match(/\/strip\.png\?[^"]+/g) ?? [];

test('strip URLs carry the style and clean text only', () => {
  const u = stripUrl(env, { style: 'header', right: 'Best XI', stage: 'Roll call', tone: 'green' });
  assert.ok(u.startsWith('https://bot.example/strip.png?v=') && u.includes('s=header') && u.includes('tone=green'));
  const a = stripArgs(new URLSearchParams('s=evil&label=<script>alert(1)</script>&tone=nope'));
  assert.equal(a.style, 'rule'); assert.ok(!/[<>]/.test(a.label)); assert.equal(a.stageColor, '#e3a21a');
  assert.equal(stripUrl({}, { style: 'rule' }), null, 'no PUBLIC_URL → no picture');
});

test('mdNotice: header strip, title, footer strip; text fallback without PUBLIC_URL', () => {
  const s = strips(mdNotice(env, '✅ Saved', 'Done.', { kind: 'Positions', tone: 'green' }));
  assert.ok(s[0].includes('s=header') && s.at(-1).includes('s=footer'), 'framed top and bottom');
  const plain = JSON.stringify(mdNotice({}, 'Saved', 'Done.'));
  assert.ok(!plain.includes('strip.png') && plain.includes('MATCHDAY'), 'text fallback keeps the label');
});

test('every button section gets a labelled strip and a padded grid', () => {
  const m = mdMessage(env, { kind: 'Test', sections: [{ label: 'Squad controls', rows: [[{ label: 'A', id: 'a' }, { label: 'B', id: 'b' }], [{ label: 'Wide', id: 'w' }]] }] });
  assert.ok(strips(m).some((u) => u.includes('s=label') && u.includes('Squad')));
  const rows = m.components[0].components.filter((c) => c.type === 1);
  assert.deepEqual(rows.map((r) => r.components.length), [2, 1]);
  assert.ok(rows[1].components[0].label.startsWith('⠀'), 'single button padded to full width');
});

test('position picker, reschedule and the Roll Call post use the matchday frame', () => {
  const pick = positionPickerMessage(42, '3-5-2 (CAM)', ['LS', 'CAM'], { env });
  assert.equal(pick.components[0].components.filter((c) => c.type === 1).length, 4, '5+5+1 positions + Save/Clear');
  assert.ok(strips(pick)[0].includes('s=header'));
  const rs = rescheduleMessage(42, Date.UTC(2026, 10, 29, 12, 30), 'matchday', env);
  assert.ok(strips(rs).length >= 4, 'header, Day, Time, Confirm, footer strips');
  const post = eventMessage(env, { id: 9, type: 'league', start: Date.now() + 864e5, duration: 240, formation: '3-5-2', status: 'scheduled', by_name: 'Mason C' }, []);
  const ps = strips(post);
  assert.ok(ps[0].includes('s=header') && ps.at(-1).includes('s=footer') && ps.filter((u) => u.includes('s=label')).length === 2);
});

test('framed() adds the strips to older posts but never past 40 components', () => {
  const m = framed(env, { components: [{ type: 17, components: [{ type: 10, content: 'x' }] }] }, { kind: 'Check-in' });
  assert.equal(strips(m).length, 2);
  const big = { components: [{ type: 17, components: Array.from({ length: 38 }, () => ({ type: 10, content: 'x' })) }] };
  assert.equal(strips(framed(env, big)).length, 0);
});

test('fitStrips drops decoration first when a post would pass 40 components', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ type: 10, content: `row ${i}` }));
  const m = fitStrips(mdMessage(env, { kind: 'Big', body: rows, sections: [{ label: 'Squad controls', rows: [[{ label: 'A', id: 'a' }]] }] }));
  assert.ok(countComponents(m.components) <= 40, 'fits');
  assert.ok(JSON.stringify(m).includes('row 29') && JSON.stringify(m).includes('"custom_id":"a"'), 'content and buttons kept');
  const rs = Array.from({ length: 19 }, (_, i) => ({ name: `P${i}`, user_id: String(i), status: i < 11 ? 'yes' : 'maybe' }));
  const faces = new Map(rs.map((r) => [r.user_id, `https://cdn.example/${r.user_id}.png`]));
  const post = eventMessage(env, { id: 9, type: 'league', start: Date.now() + 864e5, duration: 240, formation: '3-5-2', status: 'scheduled' }, rs, '', { faces, who: true });
  assert.ok(countComponents(post.components) <= 40, 'Roll Call with face rows (picture failed) stays inside the limit');
});

console.log(`All ${passed} tests passed.`);
