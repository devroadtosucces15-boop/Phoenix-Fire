(() => {
  const d = document, form = d.getElementById('scform'), msg = d.getElementById('scmsg'), list = d.getElementById('sclist'); if (!form || !msg || !list) return;
  const A = window.NorexAuth, M = window.NorexMotion, live = !!(window.NOREX_API && A?.token), btn = form.querySelector('[type=submit]');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const STAGE = { recommended: ['🔭', 'Tip received'], applied: ['📝', 'Applied'], booked: ['📅', 'Trial booked'], trialling: ['🎮', 'Trialling'], played: ['✅', 'Trial played'], signed: ['✍️', 'Signed'], released: ['👋', 'Released'], declined: ['✖️', 'Declined'] };
  const day = (t) => { try { return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return ''; } };
  const say = (text, bad) => { msg.hidden = !text; msg.textContent = text; msg.setAttribute('role', bad ? 'alert' : 'status'); msg.style.color = bad ? 'var(--red)' : ''; };
  const tip = (t) => { const [icon, name] = STAGE[t.status] || ['•', t.status]; return `<div class="sq-tip"><div><b class="fit">${esc(t.ea)}</b><small class="muted">${esc([t.platform, (t.positions || []).join('/')].filter(Boolean).join(' · '))} · ${esc(day(t.at))}</small>${t.note ? `<p class="small">“${esc(t.note)}”</p>` : ''}</div><span class="pill ${t.status === 'signed' ? 'w' : ['released', 'declined'].includes(t.status) ? 'l' : 's'}">${icon} ${esc(name)}</span></div>`; };
  const paint = (recs) => { list.innerHTML = recs.length ? `<div class="sq-tips">${recs.map(tip).join('')}</div>` : '<p class="muted small">No recommendations from you yet. The first one you send shows here with its stage.</p>'; };
  const shut = (why) => { btn.disabled = true; say(why); };
  if (!live) { paint([]); form.addEventListener('submit', (e) => { e.preventDefault(); say('Not sent: this copy of the site is not connected to the club server.', true); }); return; }

  const load = () => { M?.skeleton?.(list, 3); return A.call('/api/scout').then((r) => { list.removeAttribute('aria-busy'); paint(r.recs || []); }).catch((e) => {
    list.removeAttribute('aria-busy');
    if (e.status === 404) { list.innerHTML = ''; shut('Recommendations are switched off right now.'); return; }
    list.innerHTML = '<p class="muted small">Could not load your recommendations.</p><button type="button" class="btn ghost" data-scretry>↻ Try again</button>';
  }); };
  list.addEventListener('click', (e) => { if (e.target.closest('[data-scretry]')) load(); });

  const need = (f) => (f.ea.length < 2 ? ['ea', 'Enter the EA ID or gamertag.'] : !f.platform ? ['platform', 'Pick a platform.'] : !f.position ? ['position', 'Pick a position.'] : f.note.length < 5 ? ['note', 'Say in a few words why they fit.'] : null);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); if (btn.disabled) return;
    const v = (k) => form.elements[k].value.trim(), f = { ea: v('ea'), platform: v('platform'), position: v('position'), note: v('note') }, miss = need(f);
    if (miss) { say(miss[1], true); form.elements[miss[0]].focus(); return; }
    btn.disabled = true; say('Sending…');
    const send = () => A.call('/api/scout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ea: f.ea, platform: f.platform, positions: [f.position], note: f.note }) });
    try { const r = await (M?.submit ? M.submit(btn, send) : send()); form.reset(); paint(r.recs || []); say(`Sent. The managers have your tip about ${f.ea}.`); }
    catch (er) { say(er.status ? er.message : 'Not sent: the club server did not answer. Your text is still here, so try again.', true); }
    btn.disabled = false;
  });
  (A.ready || Promise.resolve()).then(load);
})();
