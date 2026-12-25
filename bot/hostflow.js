// 4-Stage Pro Telemetry Matchday Interactive Flows (custom_id prefix: `pf:h:<eventId>:<action>...`).
// Handles:
//   - Member: I'm In (private 11-button formation-matched multi-position picker, max 3), Maybe, Out,
//             Suggested XI (private visual + rationale; read-only for members, Dugout controls for managers),
//             Full Roster (chronological by signed_in_at priority).
//   - Manager: Close & Lineup (locks sign-ups in place + Dugout deep link), Override (User Select for ANY member),
//              Reschedule (incremental -1d/+1d and -1h/-15m/+15m/+1h), Cancel, Open Check-In, Final XI lock.
import { can, flagOn } from './roles.js';
import { orgName } from './orgconfig.js';
import { message, text, sep, footer, cards, button, buttons, gridRows, reply, notice, EPHEMERAL, IS_V2 } from './ui.js';
import { mdMessage, mdNotice } from './mdkit.js';
import { ic } from './icons.js';
import { parsePref, cleanPref, PREF_MAX } from './prefpos.js';
import { FORMATIONS, answerEvents, rsvpRows, refreshEventPost, refreshCheckinPost, setCheckin, openCheckinNow, lockFinalLineup, publishLineupCall } from './events.js';
import { normalizeFormationSlots, solveSuggestedXI, drawHostGraphic } from './hostgraphic.js';
import { checkinOpen, inLineup, whyNotOpen } from './matchflow.js';

export const HOST_FLOW_RE = /^pf:h:\d+:/;

const one = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first();
const all = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).all().then((r) => r.results);
const run = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).run();
const parse = (s, fb) => { try { return s ? JSON.parse(s) ?? fb : fb; } catch { return fb; } };
const updateMsg = (data) => ({ type: 7, data });

// Build the private formation-matched multi-position picker (5 + 5 + 1 positions, then Save / Clear), in the matchday look.
export function positionPickerMessage(eventId, formation, draft = [], { targetId = null, targetName = null, app = 'matchday', env = {} } = {}) {
  const raw = FORMATIONS[formation] ?? FORMATIONS['3-5-2'];
  const slots = normalizeFormationSlots(raw);
  const clean = cleanPref(draft, slots.map((s) => s.id));
  const prefix = targetId ? `pf:h:${eventId}:ovpos:${targetId}` : `pf:h:${eventId}:pos`;
  const saveId = targetId ? `pf:h:${eventId}:ovsave:${targetId}:${clean.join(',')}` : `pf:h:${eventId}:save:${clean.join(',')}`;
  const clearId = targetId ? `pf:h:${eventId}:ovclear:${targetId}` : `pf:h:${eventId}:clear`;
  const mkBtn = (s) => {
    const idx = clean.indexOf(s.id);
    const style = idx === 0 ? 'ok' : idx > 0 ? 'brand' : 'grey';
    const suffix = idx === 0 ? ' ★' : idx > 0 ? ' ✓' : '';
    const next = idx >= 0 ? clean.filter((x) => x !== s.id) : (clean.length < PREF_MAX ? [...clean, s.id] : clean);
    return { label: `${s.id}${suffix}`, id: `${prefix}:${s.id}:${next.join(',')}`, style, emoji: ic(`pos_${s.cat}`, app) };
  };
  const posRows = [];
  for (let k = 0; k < slots.length; k += 5) posRows.push(slots.slice(k, k + 5).map(mkBtn));
  const actions = targetId
    ? [{ label: 'Set In', id: saveId, style: 'ok', emoji: ic('md_in', app), disabled: clean.length === 0 },
       { label: 'Maybe', id: `pf:h:${eventId}:ovst:${targetId}:maybe`, style: 'grey', emoji: ic('md_maybe', app) },
       { label: 'Out', id: `pf:h:${eventId}:ovst:${targetId}:no`, style: 'no', emoji: ic('md_out', app) },
       { label: 'Clear', id: clearId, style: 'grey', emoji: ic('md_cancel', app), disabled: clean.length === 0 }]
    : [{ label: 'Save Positions', id: saveId, style: 'ok', emoji: ic('md_in', app), disabled: clean.length === 0 },
       { label: 'Clear Picks', id: clearId, style: 'grey', emoji: ic('md_cancel', app), disabled: clean.length === 0 }];
  const picked = clean.length
    ? `★ **${clean[0]}** primary${clean.length > 1 ? `\n✓ **${clean.slice(1).join(', ')}** flex` : ''}\n-# ${clean.length}/${PREF_MAX} picked`
    : `-# Tap up to ${PREF_MAX} positions: the first is your primary, the others are flex.`;
  return mdMessage(env, {
    kind: targetId ? 'Override' : 'Positions', stage: formation, tone: 'gold',
    body: [text(`## ${targetName ? `🛠 ${targetName}` : 'Pick your positions'}\n${picked}`)],
    sections: [{ label: formation, rows: posRows }, { label: targetId ? 'Set their answer' : 'Save', rows: [actions] }],
    foot: targetId ? 'Manager override · only you can see this' : 'Change it anytime before sign-ups close',
  });
}

// Build incremental Date (-1d/+1d) + Time (-1h/-15m/+15m/+1h) Reschedule message, in the matchday look.
export function rescheduleMessage(eventId, draftTs, app = 'matchday', env = {}) {
  const unix = Math.floor(draftTs / 1000);
  const rs = (d) => `pf:h:${eventId}:rs:${draftTs + d}`;
  return mdMessage(env, {
    kind: 'Reschedule', stage: 'Draft', tone: 'gold',
    body: [text(`## 📅 New kick-off\n**<t:${unix}:D>**\n**<t:${unix}:t>** · <t:${unix}:R>\n-# Nudge it, then save. Reminders follow the new time.`)],
    sections: [
      { label: 'Day', rows: [[{ label: '◀ -1 Day', id: rs(-86400e3), style: 'grey' }, { label: '+1 Day ▶', id: rs(86400e3), style: 'grey' }]] },
      { label: 'Time', rows: [[{ label: '-1 hr', id: rs(-3600e3) }, { label: '-15m', id: rs(-900e3) }, { label: '+15m', id: rs(900e3) }, { label: '+1 hr', id: rs(3600e3) }]] },
      { label: 'Confirm', rows: [[{ label: 'Save New Time', id: `pf:h:${eventId}:rssave:${draftTs}`, style: 'ok', emoji: ic('md_time', app) }]] },
    ],
    foot: 'Only you can see this',
  });
}

// Load lightweight all-time stats Map(userId → { ovr, stat, form }) from approved claims + site players JSON.
export async function loadPlayerTelemetry(env, userIds, loadSite) {
  const out = new Map();
  if (!userIds.length || !loadSite) return out;
  try {
    const [claims, players, club] = await Promise.all([
      all(env, `SELECT user_id, player FROM claims WHERE status = 'approved' AND user_id IN (${userIds.map(() => '?').join(',')})`, ...userIds),
      loadSite('players').catch(() => []),
      loadSite('club').catch(() => ({ matches: [] })),
    ]);
    const byKey = new Map((players ?? []).map((p) => [p.k, p]));
    const recentForm = (club?.matches ?? []).slice(0, 5).map((m) => m.r).filter((r) => ['W', 'D', 'L'].includes(r));
    for (const c of claims) {
      const p = byKey.get(c.player);
      if (!p) continue;
      const ovr = typeof p.avg === 'number' ? p.avg : (typeof p.r === 'number' ? p.r : 7.5);
      const stat = p.g != null && p.a != null ? `${p.g}G · ${p.a}A` : (p.gp ? `${p.gp} GP` : '');
      out.set(String(c.user_id), { ovr, stat, form: recentForm });
    }
  } catch { /* fallback to neutral 7.5 */ }
  return out;
}

export async function hostFlowInteraction(i, env, me, who, loadSite) {
  if (!env.DB) return reply(mdNotice(env, 'Database unavailable', 'Try again in a moment.', { tone: 'grey' }));
  if (!flagOn(env, who, 'events')) return reply(mdNotice(env, 'Not available yet', 'The schedule is not switched on yet.', { tone: 'grey' }));
  const parts = String(i.data?.custom_id ?? '').split(':');
  // parts: ['pf', 'h', eventId, action, ...rest]
  const eventId = Number(parts[2]) || 0;
  const action = parts[3] ?? '';
  const e = await one(env, 'SELECT * FROM events WHERE id = ?', eventId);
  if (!e) return reply(mdNotice(env, 'Event not found', 'That event no longer exists.', { tone: 'grey' }));

  const formation = FORMATIONS[e.formation] ? e.formation : '3-5-2';
  const isManager = can(who, 'events.manage');
  // Every reply from these buttons uses the matchday look (bot/mdkit.js); the header strip names what the reply is about.
  const KIND = { in: 'Positions', pos: 'Positions', clear: 'Positions', save: 'Positions', maybe: 'Answer', no: 'Answer', xi: 'Best XI', roster: 'Squad Timeline',
    ci: 'Check-in', close: 'Sign-ups', pubxi: 'Lineup Call', override: 'Override', ovpick: 'Override', ovpos: 'Override', ovclear: 'Override', ovsave: 'Override', ovst: 'Override',
    edit: 'Edit Event', editsave: 'Edit Event', resched: 'Reschedule', rs: 'Reschedule', rssave: 'Reschedule', cancel: 'Cancel Event', cancelok: 'Cancel Event' };
  const say = (title, body = '', opts = {}) => mdNotice(env, title, body, { kind: KIND[action] ?? 'Matchday', ...opts });
  const picker = (draft, o = {}) => positionPickerMessage(e.id, formation, draft, { env, ...o });
  const site = String(env.SITE_URL || '').replace(/\/?$/, '/');

  // --- Member: open multi-position picker ---
  if (action === 'in') {
    if (!can(who, 'events.rsvp')) return reply(say('Members only', `Only members of ${orgName(env)} can answer.`, { tone: 'grey' }));
    if (e.status !== 'scheduled' || e.signup_closed_at) return reply(say('Sign-ups are closed', 'A manager closed sign-ups for this event.', { tone: 'coral' }));
    const mine = await one(env, 'SELECT status, pref_pos FROM event_rsvps WHERE event_id = ? AND user_id = ?', e.id, me.u);
    const current = mine?.status === 'yes' ? parsePref(mine.pref_pos) : [];
    return reply(picker(current));
  }

  // --- Member: toggle position in ephemeral picker ---
  if (action === 'pos') {
    const nextList = (parts[5] ?? '').split(',').filter(Boolean);
    return updateMsg(picker(nextList));
  }
  if (action === 'clear') {
    return updateMsg(picker([]));
  }

  // --- Member: save positions & mark yes ---
  if (action === 'save') {
    if (e.status !== 'scheduled' || e.signup_closed_at) return updateMsg(say('Sign-ups are closed', 'A manager closed sign-ups before your change was saved.', { tone: 'coral' }));
    const chosen = cleanPref((parts[4] ?? '').split(',').filter(Boolean));
    if (!chosen.length) return updateMsg(picker([]));
    const prev = await one(env, 'SELECT status, signed_in_at, first_at FROM event_rsvps WHERE event_id = ? AND user_id = ?', e.id, me.u);
    await answerEvents(env, me, [e.id], 'yes', chosen);
    const kept = prev?.status === 'yes' && (prev.signed_in_at || prev.first_at);
    return updateMsg(say(
      `✅ You're in · ★ ${chosen[0]}`,
      `${chosen.length > 1 ? `Flex: **${chosen.slice(1).join(', ')}**\n` : ''}${kept ? 'Positions updated. Your place in the sign-up order is kept.' : 'You are on the Roll Call. Tap In again anytime to change positions.'}`,
      { stage: 'In', tone: 'green' }
    ));
  }

  // --- Member: quick Maybe / Out ---
  if (action === 'maybe' || action === 'no') {
    if (!can(who, 'events.rsvp')) return reply(say('Members only', `Only members of ${orgName(env)} can answer.`, { tone: 'grey' }));
    if (e.status !== 'scheduled' || e.signup_closed_at) return reply(say('Sign-ups are closed', 'A manager closed sign-ups for this event.', { tone: 'coral' }));
    await answerEvents(env, me, [e.id], action);
    return reply(say(
      action === 'maybe' ? '❔ You\'re a Maybe' : '❌ You\'re Out',
      `The Roll Call updated.${action === 'maybe' ? '\n-# Switching to In later starts your place in the sign-up order from that moment.' : ''}`,
      { stage: action === 'maybe' ? 'Maybe' : 'Out', tone: action === 'maybe' ? 'gold' : 'coral' }
    ));
  }

  // --- Everyone: Private Suggested XI Visualizer (Managers also get Dugout action buttons) ---
  if (action === 'xi') {
    const rsvps = await rsvpRows(env, e.id);
    const yesIds = rsvps.filter((r) => r.status === 'yes').map((r) => r.user_id);
    const stats = await loadPlayerTelemetry(env, yesIds, loadSite);
    const slots = normalizeFormationSlots(FORMATIONS[formation]);
    const enriched = rsvps.map((r) => ({ ...r, prefs: parsePref(r.pref_pos) }));
    const solved = solveSuggestedXI(slots, enriched, stats);
    const captainId = Object.values(solved.assigned).sort((a, b) => b.p.ovr - a.p.ovr)[0]?.p?.id ?? null;
    const pic = await drawHostGraphic(env, 'suggested', e.id, {
      mode: 'suggested', org: orgName(env), title: e.notes?.slice(0, 26) || 'Suggested XI', formation, slots, assigned: solved.assigned, bench: solved.bench,
      avgOvr: solved.avgOvr, chemScore: 92, captainId,
    }, yesIds);
    const dugoutUrl = `${site}staff-dugout.html?event=${e.id}&formation=${encodeURIComponent(formation)}`;
    const icApp = env?.BOT_APP || 'matchday';
    return reply(mdMessage(env, {
      kind: 'Best XI', stage: formation, tone: 'blurple',
      body: [
        text(`## ✨ Best XI\n**${solved.count}/${slots.length}** positions filled${solved.avgOvr ? ` · avg **${solved.avgOvr}**` : ''}\n-# Picked from the sign-ups: primary picks first, then flex, then a one-step shift.`),
        pic.url ? cards(pic.url) : null,
        solved.reasons.length ? text(`**Why this lineup**\n${solved.reasons.slice(0, 6).map((x) => `• ${x}`).join('\n')}`) : null,
        solved.bench.length ? text(`**Bench · ${solved.bench.length}**\n${solved.bench.slice(0, 12).map((b) => `${b.name} \`${b.mapped[0]}\` ${b.ovr.toFixed(1)}`).join(' · ')}`) : null,
      ],
      sections: isManager ? [{ label: 'Manager controls', rows: [
        [{ label: 'Publish Lineup Call', id: `pf:h:${e.id}:pubxi`, style: 'brand', emoji: ic('md_xi', icApp) }],
        [{ type: 2, style: 5, label: 'Open Match Dugout', url: dugoutUrl, emoji: ic('md_pitch', icApp) }],
      ] }] : [],
      foot: isManager ? 'Manager view · only you can see this' : 'Preview · only you can see this',
    }));
  }

  // --- Everyone: Private Full Roster (chronological by signed_in_at priority) ---
  if (action === 'roster') {
    const rsvps = await rsvpRows(env, e.id);
    const yes = rsvps.filter((r) => r.status === 'yes').sort((a, b) => (a.signed_in_at ?? a.first_at ?? a.at) - (b.signed_in_at ?? b.first_at ?? b.at));
    const maybe = rsvps.filter((r) => r.status === 'maybe');
    const out = rsvps.filter((r) => r.status === 'no');
    const lines = yes.slice(0, 35).map((r, idx) => {
      const ts = Math.floor((r.signed_in_at ?? r.first_at ?? r.at) / 1000);
      const prefs = parsePref(r.pref_pos);
      const posTxt = prefs.length ? `★ ${prefs[0]}${prefs.length > 1 ? ` · ${prefs.slice(1).join(', ')}` : ''}` : 'Any';
      return `\`#${String(idx + 1).padStart(2)}\` <t:${ts}:t> **${r.name}** — ${posTxt}`;
    });
    return reply(mdMessage(env, {
      kind: 'Squad Timeline', stage: `${yes.length} in`, tone: 'green',
      body: [
        text(`## 🕓 Squad Timeline\n-# Everyone who said In, in the order they signed up. Editing positions keeps your place.`),
        text(lines.length ? lines.join('\n') : '-# Nobody has signed up yet.'),
        maybe.length || out.length ? sep({ big: false, line: true }) : null,
        maybe.length ? text(`❔ **Maybe · ${maybe.length}**\n${maybe.map((x) => x.name).join(', ').slice(0, 800)}`) : null,
        out.length ? text(`❌ **Out · ${out.length}**\n${out.map((x) => x.name).join(', ').slice(0, 800)}`) : null,
      ],
      foot: 'Only you can see this',
    }));
  }

  // --- Check-In member actions ---
  if (action === 'ci') {
    const sub = parts[4] ?? 'ready';
    if (sub === 'open') {
      if (!isManager) return reply(say('Managers only', 'Only managers can open check-in early.', { tone: 'grey' }));
      const opened = await openCheckinNow(env, e.id, me);
      if (opened.error) return reply(say('Check-in not opened', opened.error, { tone: 'coral' }));
      return reply(say('✅ Check-in opened', 'Posted the live check-in card for this event.', { stage: 'Open', tone: 'green' }));
    }
    if (sub === 'final') {
      if (!isManager) return reply(say('Managers only', 'Only managers can lock the Final XI.', { tone: 'grey' }));
      await lockFinalLineup(env, e.id, me, loadSite);
      return reply(say('🏆 Final XI locked', 'Published the confirmed Starting XI.', { stage: 'Final', tone: 'green' }));
    }
    if (!can(who, 'events.checkin')) return reply(say('Members only', `Only members of ${orgName(env)} can answer.`, { tone: 'grey' }));
    if (sub === 'drop') {
      await setCheckin(env, me, e, false, null, 'wait');
      return reply(say('❌ Left check-in', 'Your lobby status is updated.', { stage: 'Out', tone: 'grey' }));
    }
    if (!checkinOpen(e)) return reply(say('Check-in is not open', whyNotOpen(e), { tone: 'grey' }));
    if (!inLineup(e, me.u) && !isManager) return reply(say('Not in the lineup', 'Check-in is for the players in the posted lineup. Ask a manager if you should be added.', { tone: 'grey' }));
    await setCheckin(env, me, e, true, null, sub === 'late' ? 'late' : 'ready');
    return reply(say(sub === 'late' ? '⏱ Running late' : '✅ Checked in', 'Your ring on the check-in pitch updated.', { stage: sub === 'late' ? 'Late' : 'Ready', tone: sub === 'late' ? 'gold' : 'green' }));
  }

  // ---------- Manager-only controls below ----------
  if (!isManager) return reply(say('🔒 Managers only', 'Manager controls are for managers and above.', { tone: 'grey' }));

  // Close & Lineup: locks sign-ups in place, updates public post to SIGN-UPS CLOSED with disabled buttons, offers 1-tap Publish Suggested XI OR Match Dugout
  if (action === 'close') {
    await run(env, 'UPDATE events SET signup_closed_at = ?, manager_id = COALESCE(manager_id, ?) WHERE id = ?', Date.now(), me.u, e.id);
    await refreshEventPost(env, e.id, loadSite);
    const dugoutUrl = `${site}staff-dugout.html?event=${e.id}&formation=${encodeURIComponent(formation)}`;
    const icApp = env?.BOT_APP || 'matchday';
    return reply(say(
      '🔒 Sign-ups closed',
      'The Roll Call now shows **SIGN-UPS CLOSED** and its answer buttons are off.\nNext: publish the lineup call, or set the starters yourself in the Match Dugout.',
      { stage: 'Closed', tone: 'coral', sections: [{ label: 'Next step', rows: [
        [{ label: 'Publish Lineup Call', id: `pf:h:${e.id}:pubxi`, style: 'brand', emoji: ic('md_xi', icApp) }],
        [{ type: 2, style: 5, label: 'Open Match Dugout', url: dugoutUrl, emoji: ic('md_pitch', icApp) }],
      ] }] }
    ));
  }

  // 1-Tap Publish Stage 2 Provisional Lineup Call straight to Discord
  if (action === 'pubxi') {
    const res = await publishLineupCall(env, e.id, me, loadSite);
    if (!res?.posted) return reply(say('Lineup call not posted', 'No lineup or sign-up channel is set. Add one in Organization settings, then try again.', { tone: 'coral' }));
    return reply(say('📣 Lineup call published', `Posted in <#${res.channel}> with the Starting XI card and check-in buttons.`, { stage: 'Posted', tone: 'green' }));
  }

  // Override: Step 1 -> Discord native User Select Menu (type: 5) for ANY member in the server
  if (action === 'override') {
    return reply(mdMessage(env, {
      kind: 'Override', stage: 'Step 1 of 2', tone: 'gold',
      body: [text('## 🛠 Override Player\nPick **any member of the server**, then set their answer and positions for them.\n-# Their sign-up time stays as it was.')],
      sections: [{ label: 'Choose a member', raw: true, rows: [{ type: 1, components: [{ type: 5, custom_id: `pf:h:${e.id}:ovpick`, placeholder: 'Search any server member…', min_values: 1, max_values: 1 }] }] }],
      foot: 'Manager override · only you can see this',
    }));
  }
  if (action === 'ovpick') {
    const targetId = String(i.data?.values?.[0] ?? '');
    if (!targetId) return updateMsg(say('No member picked', 'Choose a member from the list first.', { tone: 'grey' }));
    const u = i.data?.resolved?.users?.[targetId];
    const m = i.data?.resolved?.members?.[targetId];
    const targetName = String(m?.nick || u?.global_name || u?.username || 'Member').slice(0, 40);
    const existing = await one(env, 'SELECT status, pref_pos FROM event_rsvps WHERE event_id = ? AND user_id = ?', e.id, targetId);
    return updateMsg(picker(existing?.status === 'yes' ? parsePref(existing.pref_pos) : [], { targetId, targetName }));
  }
  if (action === 'ovpos') {
    const targetId = parts[4], nextList = (parts[6] ?? '').split(',').filter(Boolean);
    const row = await one(env, 'SELECT name FROM users WHERE id = ?', targetId);
    return updateMsg(picker(nextList, { targetId, targetName: row?.name || `Member ${targetId}` }));
  }
  if (action === 'ovclear') {
    const targetId = parts[4];
    const row = await one(env, 'SELECT name FROM users WHERE id = ?', targetId);
    return updateMsg(picker([], { targetId, targetName: row?.name || `Member ${targetId}` }));
  }
  if (action === 'ovsave' || action === 'ovst') {
    const targetId = parts[4];
    const status = action === 'ovsave' ? 'yes' : parts[5];
    const chosen = action === 'ovsave' ? cleanPref((parts[5] ?? '').split(',').filter(Boolean)) : undefined;
    const uRow = await one(env, 'SELECT name, avatar FROM users WHERE id = ?', targetId);
    const fakeMe = { u: targetId, n: uRow?.name || `Member ${targetId}`, a: uRow?.avatar ?? null };
    await answerEvents(env, fakeMe, [e.id], status, chosen, { override: true });
    return updateMsg(say(`🛠 Saved for ${fakeMe.n}`, `Set to **${status === 'yes' ? 'In' : status === 'maybe' ? 'Maybe' : 'Out'}**${chosen?.length ? ` · ★ ${chosen[0]}${chosen.length > 1 ? ` · flex ${chosen.slice(1).join(', ')}` : ''}` : ''}. The Roll Call updated.`, { stage: 'Saved', tone: 'green' }));
  }

  // Incremental Date & Time Reschedule
  if (action === 'resched') return reply(rescheduleMessage(e.id, e.start, 'matchday', env));
  if (action === 'rs') return updateMsg(rescheduleMessage(e.id, Number(parts[4]) || e.start, 'matchday', env));
  if (action === 'rssave') {
    const nextStart = Number(parts[4]) || e.start;
    await run(env, 'UPDATE events SET start = ?, edited_by = ?, edited_at = ?, remind24_at = NULL, remind2_at = NULL WHERE id = ?', nextStart, me.n, Date.now(), e.id);
    await refreshEventPost(env, e.id, loadSite);
    return updateMsg(say('📅 Event rescheduled', `Kick-off is now **<t:${Math.floor(nextStart / 1000)}:F>**. The post and reminders follow the new time.`, { stage: 'Saved', tone: 'green' }));
  }

  // Edit Event: a form with the hosted details (title, formation, notes). Saving rewrites the same event and refreshes the
  // post in place; everyone's answers and positions stay (positions map onto the new formation's nearest slots).
  if (action === 'edit') {
    const input = (id, lbl, value, { style = 1, max = 80, ph = '' } = {}) => ({ type: 1, components: [{ type: 4, custom_id: id, label: lbl, style, value: value ? String(value).slice(0, max) : undefined, max_length: max, required: false, placeholder: ph || undefined }] });
    return {
      type: 9,
      data: {
        custom_id: `pf:h:${e.id}:editsave`, title: 'Edit Event',
        components: [
          input('title', 'Title (blank = event type name)', e.title ?? '', { ph: 'League session' }),
          input('formation', 'Formation', formation, { max: 24, ph: '3-5-2' }),
          input('notes', 'Notes (shown under the date)', e.notes ?? '', { style: 2, max: 300, ph: 'VPG Elite Playoffs' }),
        ],
      },
    };
  }
  if (action === 'editsave') {
    const field = (id) => {
      for (const c of i.data?.components ?? []) {
        for (const x of c.components ?? (c.component ? [c.component] : [])) if (x.custom_id === id) return String(x.value ?? '').trim();
      }
      return '';
    };
    const want = field('formation');
    const key = want ? Object.keys(FORMATIONS).find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === want.toLowerCase().replace(/[^a-z0-9]/g, '')) : formation;
    if (!key) return reply(say('Formation not found', `"${want.slice(0, 24)}" is not a formation we have. Try one like 3-5-2, 4-3-3 or 4-2-3-1.`));
    const title = field('title').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').slice(0, 80) || null;
    const notes = field('notes').replace(/[\u0000-\u0009\u000b-\u001f<>]/g, ' ').slice(0, 300) || null;
    await run(env, 'UPDATE events SET title = ?, notes = ?, formation = ?, edited_by = ?, edited_at = ? WHERE id = ?', title, notes, key, me.n, Date.now(), e.id);
    await refreshEventPost(env, e.id, loadSite);
    return reply(say('✏️ Event updated', `Saved **${title ?? 'the event name'}** · **${key}**${notes ? ' · notes' : ''}.\nThe Roll Call refreshed in place; answers and positions are kept.`, { stage: 'Saved', tone: 'green' }));
  }

  // Cancel Event: asks first, because it tells everyone who answered and locks the post.
  if (action === 'cancel') {
    return reply(say('🚫 Cancel this event?', 'Everyone who said **In** or **Maybe** is told, and the Roll Call locks.\n-# This can\'t be undone from Discord.', {
      stage: 'Confirm', tone: 'coral',
      sections: [{ label: 'Confirm', rows: [[{ label: 'Yes, cancel event', style: 'no', id: `pf:h:${e.id}:cancelok`, emoji: ic('md_cancel', env?.BOT_APP || 'matchday') }]] }],
    }));
  }
  if (action === 'cancelok') {
    await run(env, "UPDATE events SET status = 'cancelled', edited_by = ?, edited_at = ? WHERE id = ?", me.n, Date.now(), e.id);
    await refreshEventPost(env, e.id, loadSite);
    return updateMsg(say('🚫 Event cancelled', 'The Roll Call is locked and everyone who answered In or Maybe is told.', { stage: 'Cancelled', tone: 'grey' }));
  }

  return reply(say('That button is out of date', 'Use the buttons on the latest Roll Call post.', { tone: 'grey' }));
}
