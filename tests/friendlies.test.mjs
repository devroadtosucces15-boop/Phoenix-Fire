import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './mock.mjs';
import { leagueMatches } from '../scripts/leaders-page.mjs';
import { t, done } from './lib.mjs';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : x.name.endsWith('.json') ? [path.join(d, x.name)] : []));
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const friendlies = new Map(walk(path.join(ROOT, 'data/matches')).map(read).filter((m) => m?.matchType === 'friendlyMatch' && Object.keys(m.clubs ?? {}).length === 2).map((m) => [String(m.matchId), m]));
t(`friendly games are in the archive (${friendlies.size})`, friendlies.size > 0);

const entries = [];
const visit = (x, file) => {
  if (Array.isArray(x)) return x.forEach((y) => visit(y, file));
  if (!x || typeof x !== 'object') return;
  if (/^[WDL]$/.test(x.res ?? '') && x.gf != null && x.ga != null && friendlies.has(String(x.id ?? x.matchId))) entries.push({ file, id: x.id ?? x.matchId, res: x.res, gf: Number(x.gf), ga: Number(x.ga) });
  Object.values(x).forEach((y) => visit(y, file));
};
for (const f of walk(path.join(ROOT, 'site'))) visit(read(f), path.basename(f));
const wrong = entries.filter((e) => e.res !== (e.gf > e.ga ? 'W' : e.gf < e.ga ? 'L' : 'D'));
t(`built site: every friendly has the result its score says (${entries.length} read)${wrong.length ? `: ${JSON.stringify(wrong.slice(0, 5))}` : ''}`, entries.length > 0 && wrong.length === 0);

const m = [...friendlies.values()][0], homeId = Object.keys(m.clubs)[0], calls = [];
leagueMatches({ homeMatches: [{ ...m, players: {} }], homeId, isHidden: () => false, oppOf: (x, id) => Object.keys(x.clubs).find((k) => k !== id), result: (...a) => { calls.push(a.length === 2 && !!a[1]); return 'W'; } });
t('the leaders page passes the opponent when it asks for a result', calls.length === 1 && calls[0]);
done();
