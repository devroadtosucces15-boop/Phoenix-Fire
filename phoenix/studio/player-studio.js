'use strict';
let S = null, tab = 'requests', sel = null, skew = 0, busyPost = false;
const drawn = {}, drafts = {}, samples = {}, images = {};
for (const [id, alt] of [['imgB', 'Result'], ['imgA', 'Original']]) document.getElementById('cmpView').prepend(Object.assign(document.createElement('img'), { id, alt }));
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WORD = { locked: 'Not started', ready: 'Ready to start', waiting: 'Waiting for you', queued: 'In line', running: 'Working', failed: 'Failed', approved: 'Approved' };
const GEN = ['sheet', 'cutout', 'pfp', 'banner'];
/* ---------- where this page runs: on the studio computer, or on the website (which supplies window.StudioHost) ---------- */
const HOST = window.StudioHost || {
  remote: false,
  url: (path) => path,
  headers: () => ({}),
  postHeaders: () => ({ 'X-Studio': '1' }),
  listen(changed, lost, back) {
    const line = new EventSource('/api/events');
    let down = false;
    line.onopen = () => { if (down) { down = false; back(); } };
    line.onmessage = changed;
    line.onerror = () => { down = true; lost(); };
  },
};
const U = (path) => HOST.url(path);
async function getState() {
  let res, data;
  try { res = await fetch(U('/api/state'), { headers: HOST.headers() }); data = await res.json(); } catch { throw new Error('The studio is not running.'); }
  if (!res.ok) throw new Error(data.error || 'The studio is not available.');
  return data;
}
const fileUrl = (r, f, dl) => U(`/api/file?id=${r.id}&name=${encodeURIComponent(f)}${dl ? '&dl=1' : ''}`);
const readFile = (f) => new Promise((ok, no) => { if (!f) return ok(null); const x = new FileReader(); x.onload = () => ok(x.result); x.onerror = no; x.readAsDataURL(f); });
const image = (src) => images[src] || (images[src] = new Promise((ok, no) => { const i = new Image(); if (HOST.remote) i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => { delete images[src]; no(new Error('image')); }; i.src = src; }));
const request = () => S.requests.find((r) => r.id === sel);
const say = (text) => { $('#msg').textContent = text || ''; };

async function post(path, body) {
  say(''); busyPost = true;
  try {
    const res = await fetch(U('/api/' + path), { method: 'POST', headers: { ...HOST.postHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  } catch (e) {
    say(e instanceof TypeError ? `No answer came back (${e.message}). Check Requests before trying again, in case it did arrive.` : e.message);
    return null;
  } finally { busyPost = false; }
}
async function refresh(redraw) {
  try {
    const first = !S;
    S = await getState(); skew = S.now - Date.now() / 1000;
    if (first) redraw = true;
  } catch (e) { say(e.message); return; }
  if (!sel || !request()) sel = S.requests.length ? S.requests[S.requests.length - 1].id : null;
  summary();
  if (tab === 'requests') board(redraw);
  else if (redraw) ({ new: newForm, accounts: accounts, setup: setup })[tab]();
}
const act = async (path, body) => { const d = await post(path, body); await refresh(true); return d; };

/* ---------- progress: real milestones, then an estimate from past run times while the model works ---------- */
function stagePct(s) {
  if (s.status === 'approved') return 100;
  if (!s.run) return s.status === 'waiting' && s.versions.length ? 100 : 0;
  let pct = s.run.pct;
  if (s.run.phase === 'generating' && s.run.generatingSince) {
    const share = Math.max(0, Date.now() / 1000 + skew - s.run.generatingSince) / Math.max(20, s.run.expected);
    pct = Math.max(pct, Math.min(90, 25 + 65 * (share < 1 ? share * 0.9 : 0.9 + 0.1 * (1 - 1 / share))));
  }
  return Math.round(pct);
}
const overallPct = (r) => (r.released ? 100 : Math.round(100 * r.stages.reduce((a, s, i) => a + (i < r.at ? 1 : i === r.at && s.run ? stagePct(s) / 100 * 0.9 : i === r.at && s.status === 'waiting' && s.versions.length ? 0.9 : 0), 0) / r.stages.length));
// A new run starts a new bar, so a retry does not stay stuck at the old, higher value.
const runKey = (r) => r.stages.find((s) => s.run)?.run.started || r.stages.find((s) => ['queued', 'running'].includes(s.status))?.id || 'idle';
function setBar(el, pct, live, key) {
  if (!el) return;
  drawn[key] = live ? Math.max(drawn[key] || 0, pct) : pct; // never moves backwards during a run
  el.classList.toggle('live', !!live);
  el.firstElementChild.style.width = drawn[key] + '%';
  el.setAttribute('aria-valuenow', drawn[key]);
}
function tick() {
  if (!S) return;
  for (const r of S.requests) {
    const running = r.stages.some((s) => ['queued', 'running'].includes(s.status));
    const key = 'q' + r.id + runKey(r);
    setBar($(`#q-${r.id} .bar`), overallPct(r), running, key);
    drawn['q' + r.id] = drawn[key] ?? overallPct(r);
    $$(`[data-pct="q${r.id}"]`).forEach((e) => { e.textContent = drawn['q' + r.id] + '%'; });
  }
  const r = request();
  if (tab !== 'requests' || !r) return;
  const overallKey = 'o' + r.id + runKey(r);
  setBar($('#overall'), overallPct(r), r.stages.some((s) => ['queued', 'running'].includes(s.status)), overallKey);
  if ($('#overallText')) $('#overallText').textContent = drawn[overallKey] + '%';
  for (const s of r.stages) {
    const box = $(`#stage-${s.id}`); if (!box) continue;
    const live = ['queued', 'running'].includes(s.status), key = `s${r.id}${s.id}${s.run ? s.run.started : s.versions.length}`;
    setBar($('.stagebar', box), stagePct(s), live, key);
    const note = $('.timing', box);
    if (note) note.textContent = s.run ? `${drawn[key]}% · ${Math.round(Date.now() / 1000 + skew - s.run.started)}s elapsed · usually about ${s.run.expected}s${s.run.phase === 'generating' ? ' · the bar is an estimate while the model works' : ''}` : s.status === 'queued' ? 'Waiting for the run ahead of it' : '';
  }
}

/* ---------- requests board ---------- */
function board(force) {
  if (!$('.board')) { $('#main').innerHTML = '<div class="board"><aside class="queue" id="queue"></aside><section id="detail"></section></div>'; force = true; }
  const count = (w) => S.requests.filter((r) => !r.released && w.includes(r.stages[r.at].status)).length;
  const qHtml = S.requests.slice().reverse().map((r) => `<button class="req" id="q-${r.id}" data-sel="${r.id}" aria-current="${r.id === sel}"><b>${esc(r.name)}</b> #${r.number} <span class="mut" data-pct="q${r.id}"></span><div class="mut">${r.released ? 'Released' : esc(S.titles[r.stages[r.at].id] + ': ' + WORD[r.stages[r.at].status])}</div><div class="bar thin" role="progressbar" aria-label="Request progress"><i style="width:${drawn['q' + r.id] || 0}%"></i></div></button>`).join('') || '<p class="mut">No requests yet.</p>';
  put($('#queue'), qHtml);
  summary(count);
  const r = request(), detail = $('#detail');
  if (!r) { put(detail, '<div class="box">No requests yet. Open <b>New request</b> to add one.</div>'); return; }
  if (detail.dataset.id !== r.id) {
    detail.dataset.id = r.id;
    detail.innerHTML = `<div class="box" id="rhead"></div><div class="line">${r.stages.map((s) => `<article class="box stage" id="stage-${s.id}"></article>`).join('')}</div>`;
    delete detail.dataset.sig;
  }
  put($('#rhead'), header(r));
  r.stages.forEach((s, i) => {
    const el = $(`#stage-${s.id}`), cur = i === r.at && !r.released;
    const sig = JSON.stringify([s, cur, r.released, r.plans[s.id], r.fit, S.settings.providers, S.config.checks[s.id], i < r.at, r.stages[2]?.chosen]);
    if (el.dataset.sig === sig && !force) return;
    if (el.dataset.sig === sig && el.contains(document.activeElement)) return;
    const scroll = $('.feed', el), atEnd = !scroll || scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 8, top = scroll?.scrollTop;
    const oldLog = $('.trace', el), logAtEnd = !oldLog || oldLog.scrollTop + oldLog.clientHeight >= oldLog.scrollHeight - 8, logTop = oldLog?.scrollTop;
    el.dataset.sig = sig;
    el.className = `box stage ${s.status} ${cur && ['waiting', 'ready'].includes(s.status) ? 'now' : ''}`;
    el.innerHTML = stageHtml(r, s, i, cur);
    const feed = $('.feed', el); if (feed) feed.scrollTop = atEnd ? feed.scrollHeight : top;
    $$('[data-draft]', el).forEach((f) => { const v = drafts[r.id + f.dataset.draft]; if (v !== undefined) f.value = v; });
    const log = $('.trace', el); if (log) log.scrollTop = logAtEnd ? log.scrollHeight : logTop;
    if (s.id === 'card' || s.id === 'release') paintCard(r);
  });
  tick();
}
function put(el, html) { if (el && el.__html !== html) { el.__html = html; el.innerHTML = html; } }
function summary() {
  const count = (w) => S.requests.filter((r) => !r.released && w.includes(r.stages[r.at].status)).length;
  $('#sum').textContent = `${count(['waiting', 'ready', 'failed'])} waiting for you · ${count(['queued', 'running'])} working`;
}
function header(r) {
  const kit = S.config.kits.find((k) => k.id === r.kit);
  return `<div class="head"><h2>${esc(r.name)}</h2><span class="mut">Shirt ${esc(r.shirt)} #${r.number} · ${esc(kit?.label || r.kit)} · created ${esc(r.created)}</span><span class="pill" id="overallText"></span></div>
  <div class="bar" id="overall" role="progressbar" aria-label="Whole request"><i></i></div>
  <div class="steps">${r.stages.map((s, i) => `<button class="step ${r.released || i < r.at ? 'approved' : i === r.at ? (['queued', 'running', 'failed'].includes(s.status) ? s.status : 'now') : ''}" data-jump="${s.id}">${i + 1}. ${esc(S.titles[s.id])}<br>${r.released ? 'Approved' : WORD[s.status]}</button>`).join('')}</div>
  <div class="row">${usingLine()}</div>
  <div class="row">${r.pfpNote ? `<span>Profile note: “${esc(r.pfpNote)}”</span>` : ''}${r.bannerNote ? `<span>Banner note: “${esc(r.bannerNote)}”</span>` : ''}</div>`;
}
function usingLine() {
  const first = S.settings.providers.find((p) => p.enabled && p.kind !== 'manual');
  const text = !first ? 'No automatic account is switched on.' : `AI steps use: <b>${esc(first.label)}</b>${first.kind === 'mcp' ? (first.signedIn ? ' (connected)' : ' <span class="err">(not connected)</span>') : ''}`;
  return `<span>${text} · Approving a step starts the next one at once and uses that account’s allowance.</span><button data-tab="accounts">Change accounts or order</button>`;
}
/* ---------- behind the scenes: every outside call, laid out ---------- */
function traceHtml(s) {
  if (!s.trace?.length) return '';
  return `<h3 style="margin-top:16px">Behind the scenes: what was sent and what came back</h3><ol class="trace">${s.trace.map((c) => `<li class="${c.ok ? '' : 'bad'}"><div class="head"><b>${c.ok ? '✓' : '✗'} ${esc(c.title)}</b>${c.times > 1 ? `<span class="mut">checked ${c.times} times, latest shown</span>` : ''}<span class="mut when">${new Date(c.t * 1000).toLocaleTimeString()} · ${c.seconds}s</span></div><div class="io"><div><span class="mut">Sent</span><pre>${esc(c.sent)}</pre></div><div><span class="mut">${c.ok ? 'Came back' : 'What went wrong'}</span><pre>${esc(c.got)}</pre></div></div></li>`).join('')}</ol>`;
}
function failureHtml(r, s, cur) {
  if (!s.error) return '';
  const bad = [...(s.trace || [])].reverse().find((c) => !c.ok);
  return `<p class="err">${bad ? `Failed at: ${esc(bad.title)}\n` : ''}${esc(s.error)}</p>${cur && s.status === 'failed' && s.job ? `<div class="row"><button class="go" data-a="collect">Collect the accepted job (nothing new is submitted)</button><span class="mut">Job ${esc(s.job.id)}</span></div>` : ''}`;
}
/* ---------- what comes out at the end ---------- */
function releasedHtml(r) {
  const made = r.stages.flatMap((s) => {
    const v = s.versions.find((x) => x.id === s.chosen);
    const names = { card: ['Fitted player', 'Kit front and back'], pfp: ['Profile picture'], banner: ['Banner'] }[s.id];
    return v && names ? v.files.map((f, n) => [names[n], f, s.id]) : [];
  });
  return `<div class="final-grid"><figure><canvas class="final chk" aria-label="Finished card"></canvas><figcaption>Card, drawn live · <button data-a="download-final">Download</button></figcaption></figure>
    ${made.map(([label, f, id]) => `<figure><img class="chk" src="${fileUrl(r, f)}" alt="${esc(label)}" data-compare="${f}" data-stage="${id}"><figcaption>${label} · <a href="${fileUrl(r, f, 1)}">Download</a></figcaption></figure>`).join('')}</div>
    <p class="mut">Also saved on the studio computer in <code>data/released/${r.id}/</code>. Nothing is sent to Discord or your site’s player cards yet.</p>`;
}
function thenStarts(r, i) {
  const next = r.stages[i + 1];
  return next && (GEN.includes(next.id) || next.id === 'card') ? ` and start ${esc(S.titles[next.id])}` : '';
}
const thumb = (src, label, dl) => `<figure class="thumb"><a href="${src}" target="_blank"><img class="chk" src="${src}" alt="${esc(label)}" loading="lazy"></a><figcaption>${esc(label)}${dl ? ` · <a href="${dl}">Download</a>` : ''}</figcaption></figure>`;
function inputsHtml(r, s) {
  const plan = r.plans[s.id];
  if (s.id === 'check') return `<div class="thumbs">${thumb(fileUrl(r, r.photos.front), 'Front photo', fileUrl(r, r.photos.front, 1))}${thumb(fileUrl(r, r.photos.back), 'Back photo', fileUrl(r, r.photos.back, 1))}</div>`;
  if (GEN.includes(s.id)) {
    if (plan.error) return `<p class="err">${esc(plan.error)}</p>`;
    return `<div class="thumbs">${plan.refs.map((x, n) => (x.ready ? thumb(U(`/api/ref?id=${r.id}&stage=${s.id}&n=${n}`), `${n + 1}. ${x.label}`, U(`/api/ref?id=${r.id}&stage=${s.id}&n=${n}&dl=1`)) : `<figure class="thumb"><div class="slot">Arrives when approved</div><figcaption>${n + 1}. ${esc(x.label)}</figcaption></figure>`)).join('')}</div>
      <h3 style="margin-top:12px">Instructions sent (${esc(plan.shape)})</h3><pre class="prompt">${esc(plan.prompt)}</pre><div class="row"><button data-copy="${s.id}">Copy instructions</button></div>`;
  }
  if (s.id === 'card') return '<p class="mut">The approved player cut-out, the kit art, the stitched crest and the card layouts. All placed by code.</p>';
  return '<p class="mut">Only the approved results above.</p>';
}
function resultsHtml(r, s, cur) {
  const busy = ['queued', 'running'].includes(s.status);
  if (s.id === 'check') return '<p class="mut">Nothing is generated here.</p>';
  if (s.id === 'release') return r.released ? releasedHtml(r) : '<p class="mut">Saves the fitted player, card settings and approved pictures. <b>Website and Discord delivery are not connected yet.</b></p>';
  if (!s.versions.length) return `<p class="mut">${busy ? 'The result appears here as soon as it is ready.' : 'No result yet.'}</p>`;
  return [...s.versions].reverse().map((v) => `<div class="version ${s.status === 'approved' && v.id === s.chosen ? 'chosen' : ''}"><div class="imgs">${v.files.map((f, n) => (s.id === 'card' && n === 0 ? '' : `<img class="chk" src="${fileUrl(r, f)}" alt="${esc(S.titles[s.id])} version ${v.id}" data-compare="${f}" data-stage="${s.id}">`)).join('')}</div>
    <div class="row"><span class="mut">Version ${v.id} · ${esc(v.by)} · ${esc(v.at)}${v.note ? ' · fix asked: ' + esc(v.note) : ''}${s.status === 'approved' && v.id === s.chosen ? ' · approved' : ''}</span></div>
    <div class="row">${v.files.map((f, n) => `<a class="btn" href="${fileUrl(r, f, 1)}">Download${v.files.length > 1 ? (n ? ' kit' : ' player') : ''}</a>`).join('')}<button data-compare="${v.files[v.files.length > 1 ? 1 : 0]}" data-stage="${s.id}">Compare</button>${cur && !busy && s.id !== 'card' ? `<button class="go" data-a="approve" data-v="${v.id}">Approve version ${v.id}${thenStarts(r, r.at)}</button>` : ''}</div></div>`).join('');
}
function actionsHtml(r, s, cur) {
  if (!cur) return s.status === 'approved' && !r.released || r.released ? `<div class="row"><button data-a="reopen">Reopen this stage (clears the later ones)</button></div>` : '';
  const busy = ['queued', 'running'].includes(s.status);
  if (s.id === 'check') return `<div class="row"><button class="go" data-a="approve">Approve request${thenStarts(r, r.at)}</button></div>`;
  if (s.id === 'release') return '<div class="row"><button class="go" data-a="approve">Release files</button></div>';
  if (busy) return '';
  if (s.id === 'card') return `<div class="row"><button class="${s.versions.length ? '' : 'go'}" data-a="build">${s.versions.length ? 'Rebuild from the cut-out' : 'Fit the player and draw the kit'}</button>${s.versions.length ? `<button class="go" data-a="approve">Approve fit${thenStarts(r, r.at)}</button>` : ''}<span class="mut">No AI, no credits.</span></div>`;
  const auto = S.settings.providers.filter((p) => p.enabled && p.kind !== 'manual'), manual = S.settings.providers.some((p) => p.enabled && p.kind === 'manual');
  return `<div class="row"><label style="flex:1;min-width:220px">Fix note for the next try (optional)<input data-draft="note-${s.id}" maxlength="300" class="note"></label>
    ${auto.length ? `<label>Account<select class="prov" data-draft="prov-${s.id}">${auto.map((p, n) => `<option value="${p.id}">${n + 1}. ${esc(p.label)}${p.kind === 'mcp' && !p.signedIn ? ' (not connected)' : ''}</option>`).join('')}</select></label><button class="go" data-a="run">${s.versions.length || s.error ? 'Redo this step' : 'Start this step'}</button>` : '<span class="mut">No automatic account is switched on.</span>'}</div>
    ${manual ? '<div class="row"><label>Or upload a picture made elsewhere<input type="file" class="up" accept="image/png,image/jpeg,image/webp"></label><button data-a="upload">Upload</button></div>' : ''}`;
}
function stageHtml(r, s, i, cur) {
  const feed = s.events.length ? `<ul class="feed">${s.events.map((e) => `<li><time>${new Date(e.t * 1000).toLocaleTimeString()}</time>${esc(e.text)}</li>`).join('')}</ul>` : `<p class="mut">${GEN.includes(s.id) ? 'When it runs, each step and anything the model says appears here live.' : 'No activity yet.'}</p>`;
  return `<span class="node">${r.released || s.status === 'approved' ? '✓' : i + 1}</span><div class="head"><h2>${esc(S.titles[s.id])}</h2><span class="pill">${r.released ? 'Approved' : WORD[s.status]}</span></div>
    <div class="bar stagebar" role="progressbar" aria-label="${esc(S.titles[s.id])} progress"><i></i></div><div class="mut timing"></div>${failureHtml(r, s, cur)}
    <div class="cols${s.id === 'release' && r.released ? ' wide' : ''}"><div><h3>Goes in</h3>${inputsHtml(r, s)}</div><div><h3>Live activity</h3>${feed}<h3 style="margin-top:12px">Check before approving</h3><ul class="checks">${(S.config.checks[s.id] || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div><div><h3>Comes out</h3>${resultsHtml(r, s, cur)}</div></div>
    ${s.id === 'card' && s.versions.length ? liveCardHtml(r, cur) : ''}${actionsHtml(r, s, cur)}${traceHtml(s)}`;
}

/* ---------- the live card: same renderer the website will use ---------- */
function sampleFor(r) {
  return samples[r.id] || (samples[r.id] = { name: r.name, position: r.position || '', overall: r.overall || '', override: '', ...Object.fromEntries(S.statKeys.map((k) => [k, r.stats[k] || ''])) });
}
function liveCardHtml(r, cur) {
  const v = sampleFor(r), field = (k, t) => `<label>${t}<input data-k="${k}" value="${esc(v[k])}" maxlength="${k === 'name' ? 20 : 7}"></label>`;
  const fit = [['scale', 'Player size', 0.01, 0.44], ['playerX', 'Player left/right', 4, 0], ['playerY', 'Player up/down', 4, 0], ['crestX', 'Crest left/right', 5, 0], ['crestY', 'Crest up/down', 5, 0], ['crestSize', 'Crest width', 4, 172]];
  return `<h3 style="margin-top:16px">Live card: change the data and it redraws instantly, with no AI</h3><div class="cardwrap"><div><canvas class="card chk" aria-label="Card preview"></canvas><div class="row"><span class="mut tierName"></span><button data-a="download-card">Download card</button><button data-compare="card" data-stage="card">Compare</button></div></div>
    <div><div class="row sample">${field('name', 'Name')}${field('position', 'Position')}${field('overall', 'Overall')}<label>Card design<select data-k="override"><option value="">Automatic from overall</option>${S.config.tiers.map((t) => `<option ${v.override === t.id ? 'selected' : ''}>${t.id}</option>`).join('')}</select></label></div>
    <div class="row sample">${S.statKeys.map((k) => field(k, k)).join('')}</div><p class="mut">These boxes are a test of what the website will do after each game. They are not saved to the player.</p>
    ${cur ? `<h3>Fit (saved with the player)</h3><div class="row sample">${fit.map(([k, t, step, d]) => `<label>${t}<input type="number" step="${step}" data-fit="${k}" value="${r.fit[k] ?? d}"></label>`).join('')}</div><div class="row"><button data-a="save-fit">Save fit</button></div>` : ''}</div></div>`;
}
async function paintCard(r) {
  const box = $('#stage-card'), canvas = box && $('canvas.card', box);
  if (!canvas) return;
  const s = r.stages.find((x) => x.id === 'card'), v = sampleFor(r);
  const version = s.versions.find((x) => x.id === s.chosen) || s.versions[s.versions.length - 1];
  const fit = { ...r.fit };
  $$('[data-fit]', box).forEach((i) => { if (i.value !== '') fit[i.dataset.fit] = Number(i.value); });
  const tier = PhoenixLiveCard.tierFor(v.overall, S.config.tiers, v.override);
  try {
    const [blank, player, crest] = await Promise.all([image(U(`/asset/card?tier=${tier}`)), image(fileUrl(r, version.files[0])), image(U('/asset/crest')), document.fonts.load('700 40px PhoenixOswald')]);
    PhoenixLiveCard.draw(canvas, { layout: S.layouts[tier], blank, player, crest, fit, data: { name: v.name, position: v.position, stats: v } });
    const final = $('#stage-release canvas.final');
    if (final) { final.width = canvas.width; final.height = canvas.height; final.getContext('2d').drawImage(canvas, 0, 0); }
    $('.tierName', box).textContent = `${tier[0].toUpperCase() + tier.slice(1)} design`;
  } catch { say('The card preview could not load.'); }
}

/* ---------- compare ---------- */
function openCompare(target, sid) {
  const r = request();
  const originals = [['Front photo', fileUrl(r, r.photos.front)], ['Back photo', fileUrl(r, r.photos.back)]];
  for (const id of ['sheet', 'cutout']) {
    const s = r.stages.find((x) => x.id === id), v = s.versions.find((x) => x.id === s.chosen);
    if (v) originals.push([S.titles[id], fileUrl(r, v.files[0])]);
  }
  originals.push(['Blank kit', U(`/asset/kit?id=${r.kit}`)]);
  const results = r.stages.flatMap((s) => s.versions.flatMap((v) => v.files.map((f, n) => [`${S.titles[s.id]} v${v.id}${v.files.length > 1 ? (n ? ' (kit)' : ' (player)') : ''}`, fileUrl(r, f), f])));
  const canvas = $('#stage-card canvas.card');
  if (canvas?.width > 300) results.push(['Live card', canvas.toDataURL('image/png'), 'card']);
  const fill = (sel, list) => { sel.innerHTML = list.map(([l], i) => `<option value="${i}">${esc(l)}</option>`).join(''); sel.__list = list; };
  fill($('#cmpA'), originals); fill($('#cmpB'), results);
  $('#cmpB').value = String(Math.max(0, results.findIndex((x) => x[2] === target)));
  const prefer = { sheet: 'Front photo', cutout: S.titles.sheet, card: target === 'card' ? S.titles.cutout : 'Blank kit' }[sid] || S.titles.sheet;
  $('#cmpA').value = String(Math.max(0, originals.findIndex((x) => x[0] === prefer)));
  showCompare(); $('#compare').showModal();
}
function showCompare() { $('#imgA').src = $('#cmpA').__list[$('#cmpA').value][1]; $('#imgB').src = $('#cmpB').__list[$('#cmpB').value][1]; }

/* ---------- new request ---------- */
function newForm() {
  const c = S.config, opts = (list, chosen) => list.map((o) => `<option value="${o.id}" ${o.id === chosen ? 'selected' : ''}>${esc(o.label || o.id + ': ' + o.text)}</option>`).join('');
  $('#main').innerHTML = `<form id="newform" class="box"><h2>New request</h2><div class="row"><label>Full body, front<input type="file" name="front" accept="image/*" required></label><label>Full body, back<input type="file" name="back" accept="image/*" required></label></div>
    <div class="row"><label>Card name<input name="name" maxlength="20" required></label><label>Shirt name<input name="shirt" maxlength="14" required></label><label>Kit number<input name="number" type="number" min="0" max="99" required></label><label>Uniform<select name="kit">${opts(c.kits.filter((k) => k.active), c.defaultKit)}</select></label></div>
    <div class="row sample"><label>Position<input name="position" maxlength="4" size="5"></label><label>Overall<input name="overall" maxlength="2" size="4"></label>${S.statKeys.map((k) => `<label>${k}<input data-stat="${k}" size="5" maxlength="7"></label>`).join('')}</div>
    <p class="mut">Position, overall and stats are only a preview here. On the website they come from live player data, so they are never part of the generated picture.</p>
    <div class="row"><label class="chk"><input type="checkbox" name="pfp"> Profile picture</label><label>Pose<select name="pose">${opts(c.poses)}</select></label><label>Note<input name="pfpNote" maxlength="200" size="40"></label></div>
    <div class="row"><label class="chk"><input type="checkbox" name="banner"> Banner</label><label>Style<select name="style">${opts(c.styles)}</select></label><label>Note<input name="bannerNote" maxlength="200" size="40"></label></div>
    <p class="mut">Creating a request generates nothing.</p><div class="row"><button class="go">Create request</button></div></form>`;
  $('#newform').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, b = { stats: {} };
    for (const n of ['name', 'shirt', 'number', 'position', 'overall', 'kit', 'pose', 'style', 'pfpNote', 'bannerNote']) b[n] = f.elements[n].value;
    b.pfp = f.elements.pfp.checked; b.banner = f.elements.banner.checked; $$('[data-stat]', f).forEach((i) => { b.stats[i.dataset.stat] = i.value; });
    b.front = await readFile(f.elements.front.files[0]); b.back = await readFile(f.elements.back.files[0]);
    const d = await post('create', b); if (d) { sel = d.id; go('requests'); }
  };
}

/* ---------- accounts ---------- */
const toolLists = {};
const BRIDGE_WORD = { off: 'Not connected', connecting: 'Connecting', waiting: 'Waiting for your approval', connected: 'Connected', error: 'Not connected' };
function bridgeHtml() {
  if (HOST.remote) return '<div class="box"><p>Account sign-ins and adding accounts are done on the studio computer’s own page, so those never travel through the website. You can switch accounts on or off and change their order here.</p></div>';
  const b = S.bridge || { state: 'off', api: '' };
  return `<div class="box"><div class="head"><h2>Website connection</h2><span class="pill">${BRIDGE_WORD[b.state] || b.state}</span></div>
    <p class="mut">This computer opens one line out to your website and keeps it open. Only your owner sign-in can use it.</p>
    ${b.code ? `<p>Type this code on the website’s Player Studio page: <b style="font-size:22px;letter-spacing:.12em">${esc(b.code)}</b></p>` : ''}${b.detail && !b.code ? `<p class="${b.state === 'error' ? 'err' : 'mut'}">${esc(b.detail)}</p>` : ''}
    <div class="row"><label style="flex:1;min-width:260px">Website server address<input id="bridgeApi" type="url" value="${esc(b.api)}"></label>${b.on ? '<button data-bridge="off">Disconnect</button>' : '<button class="go" data-bridge="on">Connect to website</button>'}</div></div>`;
}
function accounts() {
  const P = S.settings.providers;
  $('#main').innerHTML = `${bridgeHtml()}<div class="box"><h2>Accounts and order</h2><p>The first account switched on is used first. You can pick another on any stage. MCP is only the connection: each picture still uses that account’s plan or credits.</p>
    ${P.map((p, i) => `<div class="box" data-acc="${p.id}"><div class="head"><b>${i + 1}.</b><label class="chk"><input type="checkbox" data-on="${p.id}" ${p.enabled ? 'checked' : ''}> ${esc(p.label)}</label><span class="pill">${p.kind === 'mcp' ? (p.signedIn ? 'Connected' : 'Not connected') : p.kind === 'codex' ? 'Uses this computer’s Codex sign-in' : p.kind === 'agy' ? 'Uses this computer’s Antigravity sign-in' : 'No account'}</span><button data-move="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button data-move="${i}" data-d="1" ${i < P.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button></div>
      ${p.kind === 'mcp' && !HOST.remote ? `<div class="mut">${esc(p.url)}</div><div class="row">${p.signedIn ? '<button data-m="disconnect">Disconnect</button>' : '<button class="go" data-m="connect">Connect</button>'}<button data-m="test">Test and list tools (free)</button>${p.id.startsWith('mcp-') ? '<button data-m="remove">Remove</button>' : ''}</div><div class="signlink"></div>
      ${p.adapter === 'generic' ? `<div class="row"><label>Image tool name<input class="tool" value="${esc(p.tool || '')}"></label></div><label style="width:100%">Tool arguments (JSON). Use "$PROMPT", "$IMAGES", "$SHAPE" or "$ASPECT" as values<textarea class="tpl">${esc(JSON.stringify(p.template || { prompt: '$PROMPT', images: '$IMAGES' }, null, 2))}</textarea></label><div class="row"><button data-m="save-tool">Save tool settings</button></div>` : ''}
      <pre class="prompt tools" ${toolLists[p.id] ? '' : 'hidden'}>${esc(toolLists[p.id] || '')}</pre>` : ''}</div>`).join('')}
    <label class="chk"><input type="checkbox" id="fallback" ${S.settings.fallback ? 'checked' : ''}> If one fails, try the next automatically (this can spend from a second account)</label></div>
    <form class="box" id="addmcp"><h2>Add an MCP account</h2><div class="row"><label>Name<input name="label" required maxlength="40"></label><label style="flex:1;min-width:260px">Server address (https)<input name="url" type="url" required placeholder="https://example.com/mcp"></label><label>Type<select name="adapter"><option value="generic">Any image tool (you set the arguments)</option><option value="higgsfield">Higgsfield</option></select></label><button class="go">Add</button></div><p class="mut">It starts switched off. Connect and test it before using it. Only add services you trust: member photos are sent to them.</p></form>`;
  if (HOST.remote) $('#addmcp').remove();
  else $('#addmcp').onsubmit = async (e) => { e.preventDefault(); const f = e.target; await act('mcp-add', { label: f.elements.label.value, url: f.elements.url.value, adapter: f.elements.adapter.value }); };
}
const saveOrder = (order) => act('order', { order: order || S.settings.providers.map((p) => p.id), enabled: $$('[data-on]').filter((x) => x.checked).map((x) => x.dataset.on), fallback: $('#fallback').checked });
async function accountAction(t) {
  const box = t.closest('[data-acc]'), id = box.dataset.acc, m = t.dataset.m;
  if (m === 'connect') {
    const d = await post('mcp-connect', { id });
    if (d) $('.signlink', box).innerHTML = `<p><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Open the sign-in page for ${esc(new URL(d.url).hostname)}</a>. Sign in there; this page updates when you finish.</p>`;
  } else if (m === 'test') {
    const d = await post('mcp-test', { id });
    if (d) { toolLists[id] = `Connection works. ${d.tools.length} tools:\n` + d.tools.map((x) => `• ${x.name} (${x.inputs.join(', ')})`).join('\n'); accounts(); }
  } else if (m === 'disconnect') await act('mcp-disconnect', { id });
  else if (m === 'remove') { if (confirm('Remove this account from the studio?')) await act('mcp-remove', { id }); }
  else if (m === 'save-tool') await act('mcp-update', { id, tool: $('.tool', box).value, template: $('.tpl', box).value });
}

/* ---------- setup ---------- */
function setup() {
  const c = S.config;
  const presets = (group, title) => `<div class="box"><h2>${title}</h2><p class="mut">What members can choose. A template picture, if you add one, is sent as the look to follow for that choice.</p><div class="grid">${c[group].map((p) => `<div class="version" data-preset="${p.id}" data-group="${group}"><b>${esc(p.id)}</b><textarea style="min-height:70px">${esc(p.text)}</textarea>${p.image ? `<img src="${U(`/asset/preset?name=${p.image}`)}" alt="Template picture for ${esc(p.id)}">` : '<p class="mut">No template picture: the club example is used.</p>'}<input type="file" accept="image/*"><div class="row"><button data-s="preset-save">Save</button><button data-s="preset-remove">Remove</button></div></div>`).join('')}
    <div class="version" data-preset="" data-group="${group}"><b>Add new</b><input class="pname" placeholder="Short name" maxlength="24"><textarea style="min-height:70px" placeholder="Describe it"></textarea><input type="file" accept="image/*"><div class="row"><button class="go" data-s="preset-save">Add</button></div></div></div></div>`;
  $('#main').innerHTML = `<div class="box"><h2>Kits</h2><p class="mut">Changes apply to new requests and any picture generated afterwards. Approved pictures do not change.</p><div class="grid">${c.kits.map((k) => `<div class="version" data-kit="${k.id}"><img src="${U(`/asset/kit?id=${k.id}`)}" alt="${esc(k.label)}"><b>${esc(k.label)}</b> ${c.defaultKit === k.id ? '<span class="pill">Default</span>' : ''}${k.active ? '' : ' <span class="mut">(hidden)</span>'}<div class="row"><button data-s="kit-default" ${c.defaultKit === k.id ? 'disabled' : ''}>Make default</button><button data-s="kit-toggle">${k.active ? 'Hide' : 'Show'}</button></div><details><summary>Crest, name and number placement</summary><div class="row sample">${Object.entries(k.layout).map(([n, v]) => `<label>${n}<input type="number" data-l="${n}" value="${v}"></label>`).join('')}</div><button data-s="kit-layout">Save placement</button></details></div>`).join('')}
    <form class="version" id="addkit"><b>Add a kit</b><p class="mut">Same shape as the built-in art (2048 × 1360): front on the left, back on the right, no crest, name or number.</p><label>Name<input name="label" required maxlength="30"></label><label>Kit picture<input type="file" name="image" accept="image/*" required></label><div class="row"><label>Lettering<input type="color" name="ink0" value="#ffffff"></label><label>Outline<input type="color" name="ink1" value="#111111"></label></div><div class="row"><button class="go">Add kit</button></div></form></div></div>
    <div class="box"><h2>Instructions for each AI step</h2>${GEN.map((s) => `<div data-prompt="${s}"><h3 style="margin-top:12px">${esc(S.titles[s])} ${c.prompts[s] ? '(changed by you)' : '(original)'}</h3><textarea data-draft="prompt-${s}">${esc(c.prompts[s] || S.builtinPrompts[s])}</textarea><div class="row"><button data-s="prompt-save">Save</button><button data-s="prompt-reset">Back to original</button></div></div>`).join('')}</div>
    ${presets('poses', 'Profile picture poses')}${presets('styles', 'Banner styles')}
    <div class="box"><h2>Card colour rules</h2><p class="mut">The lowest overall that earns each design. Leave empty to give that design by hand only.</p><div class="row sample">${c.tiers.map((t) => `<label>${t.id}<input data-tier="${t.id}" value="${t.min ?? ''}" maxlength="2"></label>`).join('')}<button data-s="tiers">Save rules</button></div></div>
    <div class="box"><h2>What to check before approving</h2><div class="grid">${Object.keys(c.checks).map((s) => `<div data-checks="${s}"><h3>${esc(S.titles[s])}</h3><textarea style="min-height:100px">${esc(c.checks[s].join('\n'))}</textarea><button data-s="checks">Save</button></div>`).join('')}</div></div>`;
  $('#addkit').onsubmit = async (e) => { e.preventDefault(); const f = e.target; await act('setup', { action: 'kit-add', label: f.elements.label.value, ink: [f.elements.ink0.value, f.elements.ink1.value], image: await readFile(f.elements.image.files[0]) }); };
}
async function setupAction(t) {
  const s = t.dataset.s, kit = t.closest('[data-kit]'), pre = t.closest('[data-preset]'), prm = t.closest('[data-prompt]'), chk = t.closest('[data-checks]');
  let b;
  if (s === 'kit-default') b = { action: 'kit-update', id: kit.dataset.kit, makeDefault: true };
  else if (s === 'kit-toggle') b = { action: 'kit-update', id: kit.dataset.kit, active: !S.config.kits.find((k) => k.id === kit.dataset.kit).active };
  else if (s === 'kit-layout') b = { action: 'kit-update', id: kit.dataset.kit, layout: Object.fromEntries($$('[data-l]', kit).map((i) => [i.dataset.l, i.value])) };
  else if (s.startsWith('prompt')) b = { action: 'prompt', stage: prm.dataset.prompt, text: s === 'prompt-reset' ? '' : $('textarea', prm).value };
  else if (s === 'preset-save') b = { action: 'preset', group: pre.dataset.group, id: pre.dataset.preset, name: $('.pname', pre)?.value, text: $('textarea', pre).value, image: await readFile($('input[type=file]', pre).files[0]) };
  else if (s === 'preset-remove') { if (!confirm('Remove this choice?')) return; b = { action: 'preset', group: pre.dataset.group, id: pre.dataset.preset, remove: true }; }
  else if (s === 'tiers') b = { action: 'tiers', mins: Object.fromEntries($$('[data-tier]').map((i) => [i.dataset.tier, i.value])) };
  else b = { action: 'checks', stage: chk.dataset.checks, text: $('textarea', chk).value };
  const y = scrollY; const d = await post('setup', b); if (d) { await refresh(true); scrollTo(0, y); say(''); }
}

/* ---------- events ---------- */
function go(name) {
  tab = name; say('');
  $$('#tabs button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === name ? 'page' : 'false'));
  $('#main').innerHTML = '';
  refresh(true);
}
document.addEventListener('input', (e) => {
  const t = e.target, r = S && request();
  if (t.id === 'cmpPos') return $('#cmpView').style.setProperty('--pos', t.value + '%');
  if (t.dataset.draft && r) drafts[r.id + t.dataset.draft] = t.value;
  if (tab === 'requests' && r && t.closest('#stage-card')) { if (t.dataset.k) sampleFor(r)[t.dataset.k] = t.value; if (t.dataset.k || t.dataset.fit) paintCard(r); }
});
document.addEventListener('change', (e) => {
  if (tab === 'accounts' && (e.target.dataset.on || e.target.id === 'fallback')) saveOrder();
  if (e.target.id === 'cmpA' || e.target.id === 'cmpB') showCompare();
});
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, img[data-compare]');
  if (!t) return;
  if (t.dataset.tab) return go(t.dataset.tab);
  if (t.id === 'cmpClose') return $('#compare').close();
  if (t.id === 'cmpMode') { const side = $('#cmpView').classList.toggle('side'); $('#cmpView').classList.toggle('slide', !side); $('#cmpPos').hidden = side; t.textContent = side ? 'Slider' : 'Side by side'; return; }
  if (t.dataset.sel) { sel = t.dataset.sel; return board(true); }
  if (t.dataset.jump) return $(`#stage-${t.dataset.jump}`).scrollIntoView({ behavior: 'smooth' });
  if (t.dataset.compare) return openCompare(t.dataset.compare, t.dataset.stage);
  if (t.dataset.copy) { await navigator.clipboard.writeText(request().plans[t.dataset.copy].prompt); t.textContent = 'Copied'; return; }
  if (t.dataset.move !== undefined) { const ids = S.settings.providers.map((p) => p.id), i = +t.dataset.move, j = i + +t.dataset.d; [ids[i], ids[j]] = [ids[j], ids[i]]; return saveOrder(ids); }
  if (t.dataset.bridge) { await act(t.dataset.bridge === 'on' ? 'bridge-on' : 'bridge-off', { api: $('#bridgeApi').value }); return; }
  if (t.dataset.m) return accountAction(t);
  if (t.dataset.s) return setupAction(t);
  const a = t.dataset.a;
  if (!a) return;
  const box = t.closest('.stage'), stage = box.id.slice(6), r = request(), b = { id: sel, stage };
  if (a === 'download-card') { const link = document.createElement('a'); link.download = `${r.name.replace(/[^\w-]/g, '')}-card.png`; link.href = $('canvas.card', box).toDataURL('image/png'); link.click(); return; }
  if (a === 'download-final') { const link = document.createElement('a'); link.download = `${r.name.replace(/[^\w-]/g, '')}-card.png`; link.href = $('canvas.final', box).toDataURL('image/png'); link.click(); return; }
  if (a === 'reopen' && !confirm('Reopen this stage? Later results are cleared and must be redone.')) return;
  t.disabled = true;
  if (a === 'approve') { b.version = t.dataset.v; if (stage === 'card' && !(await post('fit', { id: sel, fit: Object.fromEntries($$('[data-fit]', box).map((i) => [i.dataset.fit, i.value])) }))) { t.disabled = false; return; } await act('approve', b); }
  else if (a === 'run') { b.provider = $('.prov', box).value; b.note = $('.note', box).value; if (await act('run', b)) delete drafts[sel + 'note-' + stage]; }
  else if (a === 'collect') await act('run', { ...b, resume: true });
  else if (a === 'upload') { b.image = await readFile($('.up', box).files[0]); await act('upload', b); }
  else if (a === 'build') await act('build', b);
  else if (a === 'save-fit') await act('fit', { id: sel, fit: Object.fromEntries($$('[data-fit]', box).map((i) => [i.dataset.fit, i.value])) });
  else if (a === 'reopen') await act('reopen', b);
  t.disabled = false;
});

/* ---------- live line: the studio says when something changed; the page never has to ask on a timer ---------- */
let loading = false, again = false;
async function pushed() {
  if (loading) { again = true; return; }
  loading = true;
  do {
    again = false;
    if (busyPost) break; // the action in flight redraws when it ends
    if (tab === 'requests') await refresh(false);
    else if (tab === 'accounts') { // notice a finished sign-in without wiping what is being typed
      try {
        const next = await getState();
        const key = (v) => JSON.stringify([v.settings, v.bridge]);
        if (key(next) !== key(S)) { S = next; accounts(); }
      } catch (e) { say(e.message); }
    }
  } while (again);
  loading = false;
}
HOST.listen(
  () => (S ? pushed() : refresh(true)),
  () => say('Lost the live connection. Reconnecting.'),
  () => { say(''); refresh(true); },
);
setInterval(tick, 500);
refresh(true);
