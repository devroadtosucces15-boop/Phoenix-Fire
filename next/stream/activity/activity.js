/* The watch Activity: the club's Twitch stream inside a Discord voice channel. Runs in Discord (its page proxy) and also in a plain browser for testing.
   Name, motto and channel come from overlay-brand.js and activity-config.js (config.json at build time). */
(function () {
  'use strict';
  var B = window.PF_BRAND || {}, C = window.PF_ACTIVITY || {}, Q = new URLSearchParams(location.search), $ = function (id) { return document.getElementById(id); };
  var channel = String(C.channel || Q.get('channel') || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 25);
  var inDiscord = /\.discordsays\.com$/.test(location.hostname), sdk = null;
  var root = document.documentElement.style; if (B.accent) root.setProperty('--accent', B.accent); if (B.ink) root.setProperty('--ink', B.ink); if (B.goldTop) root.setProperty('--gold', B.goldTop);
  $('name').textContent = (B.name || 'Live') + ' · LIVE'; $('motto').textContent = B.motto || ''; if (B.crest) $('crest').src = B.crest;

  // Twitch's own player cannot run inside Discord: Discord's page rules (read from the live Activity address, 2026-12-19) allow scripts and frames from the Activity's own address
  // only, and Twitch's player page loads its scripts from assets.twitch.tv. No URL mapping changes that, because the player page names those hosts itself.
  // So inside Discord the stage plays the club's own relay of the stream (relay/, HLS through the mapping /.proxy/relay) when it answers, and shows Twitch's live
  // preview image (/.proxy/preview -> static-cdn.jtvnw.net, refreshed every minute) while it does not. A plain browser (testing) keeps the real Twitch player.
  function status(t) { $('blocked').textContent = t; }
  var log = [], t0 = Date.now(); // every step is written on screen, so a blank stage says how far it got (read the line in a screenshot)
  function note(s) { log.push(Math.round((Date.now() - t0) / 100) / 10 + 's ' + s); status(log.slice(-4).join(' · ')); }
  if (inDiscord && window.matchMedia && matchMedia('(pointer: coarse)').matches) document.documentElement.classList.add('phone');
  document.addEventListener('securitypolicyviolation', function (e) { note('Discord blocked ' + (e.effectiveDirective || e.violatedDirective || '') + ' ' + String(e.blockedURI || 'unknown').slice(0, 60)); });

  // the picture area stays 16:9 inside the stage; the alert layer is a 1920 x 1080 page scaled onto it
  var frame = $('frame'), layer = $('layer');
  function fit() { var st = frame.parentNode, w = Math.min(st.clientWidth, st.clientHeight * 16 / 9); if (w > 0) { frame.style.width = Math.floor(w) + 'px'; layer.style.transform = 'scale(' + (w / 1920) + ')'; } }
  fit(); window.addEventListener('resize', fit); if (window.ResizeObserver) new ResizeObserver(fit).observe(frame.parentNode);
  function overlay() { // the club's stream alerts and goal bars, drawn over the picture (clip playback needs Twitch's frame, which Discord blocks, so it stays off here)
    if (C.overlay === false || !channel) return;
    layer.src = 'overlay/?widget=alerts,goals&channel=' + encodeURIComponent(channel) + (typeof C.overlay === 'string' && C.overlay ? '&cfg=' + encodeURIComponent(C.overlay) : '') + (Q.get('demo') === '1' ? '&demo=1' : '');
    layer.hidden = false; // ?demo=1 plays sample alerts (testing)
  }

  var RELAY = '/.proxy/relay/' + String(C.relayPath || 'live').replace(/[^\w-]/g, '') + '/index.m3u8?cookieCheck=1', video = $('video'), hls = null, playing = false;
  // ?cookieCheck=1: asked plainly, MediaMTX first answers with a redirect to a root path (/live/...), which leaves the mapping; asked this way it answers at once and keeps the viewer's session in the address.
  function showShot() { // the fallback picture, also shown while the relay starts
    var shot = $('shot'); if (playing) return; video.hidden = true; shot.hidden = false;
    var refresh = function () { if (!playing) shot.src = '/.proxy/preview/previews-ttv/live_user_' + channel + '-1280x720.jpg?t=' + Math.floor(Date.now() / 60000); };
    if (!shot.dataset.on) { shot.dataset.on = '1'; shot.onload = function () { if (!playing) { note('preview image ' + shot.naturalWidth + 'x' + shot.naturalHeight); $('hint').textContent = 'Live preview, refreshed every minute. Open on Twitch for the live video.'; } };
      shot.onerror = function () { note('preview image did not load (stream offline, or the /preview mapping is missing)'); }; setInterval(refresh, 60000); }
    refresh();
  }
  function stopRelay(why) { playing = false; if (hls) { try { hls.destroy(); } catch (e) {} hls = null; } video.removeAttribute('src'); $('sound').hidden = true; note(why); showShot(); setTimeout(tryRelay, 60000); }
  function startRelay() {
    video.muted = true; // browsers only start video by themselves when it is silent; "Sound on" is one tap
    if (window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ liveSyncDurationCount: 3, maxBufferLength: 20 }); hls.loadSource(RELAY); hls.attachMedia(video);
      hls.on(window.Hls.Events.ERROR, function (ev, d) { if (!d || !d.fatal) return; if (d.type === 'mediaError' && !video.dataset.recovered) { video.dataset.recovered = '1'; return hls.recoverMediaError(); } stopRelay('relay stopped (' + (d.details || d.type) + ')'); });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) { video.src = RELAY; video.onerror = function () { stopRelay('relay stopped'); }; } // iPhone plays HLS by itself
    else return note('this device cannot play the relay');
    video.addEventListener('playing', function () { if (playing) return; playing = true; $('shot').hidden = true; video.hidden = false; $('sound').hidden = false; note('live video from the relay ' + video.videoWidth + 'x' + video.videoHeight); $('hint').textContent = 'Live from the club relay, a few seconds behind Twitch.'; }, { once: true });
    var p = video.play(); if (p && p.catch) p.catch(function () {});
  }
  var tries = 0;
  function tryRelay() { // the relay only pulls the stream while somebody watches, so the first answer can take a while: ask patiently, show the preview meanwhile
    if (playing || C.relay === false) return; tries++;
    var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, 40000);
    fetch(RELAY, { cache: 'no-store', credentials: 'same-origin', signal: ctl ? ctl.signal : undefined }).then(function (r) { return r.ok ? r.text() : Promise.reject(new Error('answer ' + r.status)); })
      .then(function (t) { clearTimeout(timer); if (t.indexOf('#EXTM3U') !== 0) throw new Error('not a playlist'); note('relay answered'); startRelay(); })
      .catch(function (e) { clearTimeout(timer); note('relay not available (' + String(e && e.message || e).slice(0, 40) + ')'); setTimeout(tryRelay, tries < 3 ? 8000 : 60000); });
  }
  $('sound').onclick = function () { video.muted = !video.muted; if (!video.muted) { var p = video.play(); if (p && p.catch) p.catch(function () {}); } $('sound').textContent = video.muted ? 'Sound on' : 'Sound off'; };

  if (!channel) { $('player').hidden = true; $('none').hidden = false; frame.hidden = true; }
  else if (inDiscord) { $('player').hidden = true; note('page in Discord'); showShot(); tryRelay(); overlay(); }
  else {
    note('page in a browser'); $('player').addEventListener('load', function () { note('player frame loaded'); });
    $('player').src = 'https://player.twitch.tv/?channel=' + encodeURIComponent(channel) + '&parent=' + encodeURIComponent(location.hostname) + '&autoplay=true&muted=true';
  }

  function open(url) { if (sdk) sdk.commands.openExternalLink({ url: url }).catch(function () {}); else window.open(url, '_blank', 'noopener'); }
  $('open').onclick = function () { if (channel) open('https://www.twitch.tv/' + channel); };
  $('chat').onclick = function () { if (channel) open('https://www.twitch.tv/popout/' + channel + '/chat?popout='); };

  if (inDiscord && window.DiscordSDK) { // the Activity's id is the first part of its host name; ready() takes down Discord's loading screen
    try { sdk = new window.DiscordSDK(location.hostname.split('.')[0]); sdk.ready().catch(function () {}); } catch (e) { sdk = null; }
  }
})();
