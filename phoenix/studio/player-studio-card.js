/* Phoenix live card: ONE renderer for the studio and (later) the website. No AI.
   Saved once per player: the fitted player cut-out. Everything else is read fresh at draw time:
   card design (from the rating), position, name and stats.
   draw(canvas, {layout, blank, player, crest, data: {name, position, stats}, fit}) */
(function (root) {
  'use strict';
  const STATS = ['GLS', 'AST', 'RAT', 'PAS', 'TKL', 'GP'];
  const CREST = { x: 1340, y: 1245, width: 172 }; // on the 2048 x 2048 fitted cut-out

  /* tiers: [{id, min}] ; min null = only ever given by hand. */
  function tierFor(rating, tiers, override) {
    if (override) return override;
    const ranked = tiers.filter((t) => t.min !== null && t.min !== '').sort((a, b) => a.min - b.min);
    let id = ranked[0].id; // no rating yet: the lowest design
    if (rating !== null && rating !== '' && !Number.isNaN(Number(rating))) for (const t of ranked) if (Number(rating) >= t.min) id = t.id;
    return id;
  }
  const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
  const make = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  function dressed(player, crest, fit) {
    const c = make(player.width, player.height), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(player, 0, 0);
    const frame = g.getImageData(0, 0, c.width, c.height), a = frame.data;
    for (let i = 3; i < a.length; i += 4) if (a[i] < 40) a[i] = 0; // drop faint halo pixels
    g.putImageData(frame, 0, 0);
    const w = fit.crestSize || CREST.width, h = (w * crest.height) / crest.width;
    g.save(); g.shadowColor = 'rgba(0,0,0,.42)'; g.shadowBlur = 9; g.shadowOffsetX = 4; g.shadowOffsetY = 6;
    g.drawImage(crest, CREST.x + (fit.crestX || 0) - w / 2, CREST.y + (fit.crestY || 0) - h / 2, w, h);
    g.restore();
    return c;
  }

  function label(g, text, spec, x, y, align) {
    let size = spec.size;
    const font = () => `700 ${size}px "PhoenixOswald", Oswald, Impact, sans-serif`;
    g.save(); g.font = font();
    while (g.measureText(text).width > spec.maxWidth && size > 18) { size -= 2; g.font = font(); }
    const grad = g.createLinearGradient(0, -size / 2, 0, size / 2);
    for (const [stop, colour] of spec.colours) grad.addColorStop(stop, colour);
    g.translate(x, y); g.transform(1, 0, -(spec.slant || 0), 1, 0, 0);
    g.textAlign = align || 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.92)'; g.shadowBlur = 5; g.shadowOffsetX = 3; g.shadowOffsetY = 4;
    g.fillStyle = grad; g.fillText(text, 0, 0);
    g.restore();
  }

  function draw(canvas, { layout, blank, player, crest, data, fit = {} }) {
    canvas.width = layout.width; canvas.height = layout.height;
    const g = canvas.getContext('2d');
    g.drawImage(blank, 0, 0, layout.width, layout.height);
    if (player) {
      const layer = make(layout.width, layout.height), p = layer.getContext('2d');
      const base = layout.player.scale / 0.44, scale = (fit.scale || 0.44) * base;
      const x = layout.player.at[0] + (fit.playerX || 0) - 1030 * scale, y = layout.player.at[1] + (fit.playerY || 0) - 40 * scale;
      p.beginPath(); layout.window.forEach(([px, py], i) => p[i ? 'lineTo' : 'moveTo'](px, py)); p.closePath(); p.clip();
      const img = dressed(player, crest, fit);
      p.drawImage(img, x, y, img.width * scale, img.height * scale);
      for (const [colour, blur] of [['rgba(20,4,0,.75)', 34], ['rgba(255,140,30,.65)', 14]]) { // depth behind the player
        g.save(); g.beginPath(); layout.window.forEach(([px, py], i) => g[i ? 'lineTo' : 'moveTo'](px, py)); g.clip();
        g.shadowColor = colour; g.shadowBlur = blur; g.drawImage(layer, 0, 0); g.restore();
      }
      g.drawImage(layer, 0, 0);
    }
    label(g, show(data.position).toUpperCase(), layout.position, layout.position.x, layout.position.y);
    label(g, show(data.name).toUpperCase(), layout.name, layout.name.x, layout.name.y);
    STATS.forEach((key, i) => label(g, show((data.stats || {})[key]), layout.stats, layout.stats.x[i % 3], layout.stats.y[Math.floor(i / 3)]));
    return canvas;
  }

  root.PhoenixLiveCard = { draw, tierFor, STATS };
})(window);
