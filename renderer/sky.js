'use strict';

// Cielo según la hora real: degradado por bandas, sol/luna, estrellas, estrellas fugaces, nubes y pájaros.
// Se dibuja antes que las islas, así que todo lo de aquí queda siempre por detrás.
(() => {
  const { hash } = window.VillageSprites;

  const PALETTES = {
    night: ['#0d0e1f', '#141629', '#1a1c2c', '#20233f', '#262c55'],
    dawn: ['#29366f', '#6a4a8f', '#b9577a', '#ef7d57', '#ffcd75'],
    day: ['#3b5dc9', '#418fe0', '#41a6f6', '#73c6f7', '#a6e3f7'],
    dusk: ['#1f2450', '#5d275d', '#b13e53', '#ef7d57', '#ffb26b'],
  };
  // [hora, paleta, oscuridad]
  const KEYS = [
    [0, 'night', 1],
    [5, 'night', 1],
    [6.5, 'dawn', 0.35],
    [8, 'day', 0],
    [18, 'day', 0],
    [19.5, 'dusk', 0.45],
    [21, 'night', 1],
    [24, 'night', 1],
  ];

  const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mix = (a, b, k) => {
    const [ra, ga, ba] = hexToRgb(a);
    const [rb, gb, bb] = hexToRgb(b);
    const c = (x, y) => Math.round(x + (y - x) * k);
    return `rgb(${c(ra, rb)},${c(ga, gb)},${c(ba, bb)})`;
  };

  function frameAt(hour) {
    const h = ((hour % 24) + 24) % 24;
    let i = 0;
    while (i < KEYS.length - 2 && h >= KEYS[i + 1][0]) i += 1;
    const [h0, p0, d0] = KEYS[i];
    const [h1, p1, d1] = KEYS[i + 1];
    const k = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
    return {
      colors: PALETTES[p0].map((c, j) => mix(c, PALETTES[p1][j], k)),
      darkness: d0 + (d1 - d0) * k,
    };
  }

  function lighting(hour) {
    const { darkness } = frameAt(hour);
    const h = ((hour % 24) + 24) % 24;
    const phase = darkness >= 0.7 ? 'night' : darkness <= 0.05 ? 'day' : h < 12 ? 'dawn' : 'dusk';
    return { phase, darkness };
  }

  let background = null;

  function renderGradient(w, h, colors) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const bandH = h / colors.length;
    for (let y = 0; y < h; y += 1) {
      const i = Math.min(colors.length - 1, Math.floor(y / bandH));
      g.fillStyle = colors[i];
      g.fillRect(0, y, w, 1);
      if (y < (i + 1) * bandH - 2 || i === colors.length - 1) continue;
      // Tramado de 2 filas entre bandas, al estilo de las consolas antiguas.
      g.fillStyle = colors[i + 1];
      for (let x = y % 2; x < w; x += 2) g.fillRect(x, y, 1, 1);
    }
    return c;
  }

  function disc(ctx, cx, cy, r, color, skip) {
    ctx.fillStyle = color;
    for (let dy = -r; dy <= r; dy += 1) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy));
      for (let dx = -half; dx <= half; dx += 1) {
        if (skip && skip(dx, dy)) continue;
        ctx.fillRect(cx + dx, cy + dy, 1, 1);
      }
    }
  }

  // Posición en arco: p=0 sale por la izquierda, p=1 se pone por la derecha.
  const arc = (w, h, p) => ({
    x: Math.round(w * (0.08 + 0.84 * p)),
    y: Math.round(h * 0.62 - Math.sin(Math.PI * p) * h * 0.5),
  });

  function drawSunAndMoon(ctx, w, h, hour) {
    if (hour >= 6 && hour <= 20) {
      const { x, y } = arc(w, h, (hour - 6) / 14);
      const low = hour < 8 || hour > 18;
      disc(ctx, x, y, 6, low ? '#ef7d57' : '#ffe08a');
      disc(ctx, x, y, 4, low ? '#ffcd75' : '#fff3c4');
    }
    const moonP = ((hour - 19 + 24) % 24) / 12;
    if (moonP <= 1) {
      const { x, y } = arc(w, h, moonP);
      disc(ctx, x, y, 5, '#f4f4f4', (dx, dy) => (dx - 3) ** 2 + (dy + 1) ** 2 < 18);
    }
  }

  function drawStars(ctx, w, h, t, darkness) {
    if (darkness < 0.3) return;
    ctx.globalAlpha = Math.min(1, (darkness - 0.3) / 0.5);
    for (let i = 0; i < 45; i += 1) {
      const glow = Math.sin(t / 700 + i * 1.7);
      if (glow < -0.3) continue;
      ctx.fillStyle = glow > 0.7 ? '#f4f4f4' : '#566c86';
      ctx.fillRect(hash(`sx${i}`) % w, hash(`sy${i}`) % Math.max(1, Math.floor(h * 0.75)), 1, 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawShootingStar(ctx, w, h, t, darkness) {
    if (darkness < 0.6) return;
    const period = 9000;
    const cycle = Math.floor(t / period);
    const seed = hash(`shoot${cycle}`);
    if (seed % 3 === 0) return;
    const p = (t % period) / 700;
    if (p > 1) return;
    const sx = 30 + (seed % Math.max(1, w - 40));
    const sy = 4 + ((seed >> 8) % Math.max(1, Math.floor(h * 0.3)));
    const len = 18;
    for (let i = 0; i < 7; i += 1) {
      const q = p * len - i;
      if (q < 0) continue;
      ctx.globalAlpha = (1 - i / 7) * (1 - p * 0.6);
      ctx.fillStyle = i === 0 ? '#ffffff' : '#ffcd75';
      ctx.fillRect(Math.round(sx - q), Math.round(sy + q / 2), 1, 1);
    }
    ctx.globalAlpha = 1;
  }

  const CLOUD = ['....xxx.......', '..xxxxxxx.xx..', '.xxxxxxxxxxxxx', 'xxxxxxxxxxxxxx', '.ssssssssssss.'];

  function drawClouds(ctx, w, h, t, darkness, phase) {
    const body = phase === 'day' ? '#f4f4f4' : phase === 'night' ? '#333c57' : '#ffd6c2';
    const shade = phase === 'day' ? '#c2d3dd' : phase === 'night' ? '#262c55' : '#e0a3a3';
    ctx.globalAlpha = phase === 'night' ? 0.55 : 0.9;
    for (let i = 0; i < 4; i += 1) {
      const seed = hash(`cloud${i}`);
      const speed = 1.5 + (seed % 30) / 10;
      const span = w + 40;
      const x = Math.round(((t / 1000) * speed + (seed % span)) % span) - 20;
      const y = 6 + ((seed >> 6) % Math.max(1, Math.floor(h * 0.55)));
      CLOUD.forEach((row, ry) =>
        [...row].forEach((ch, rx) => {
          if (ch === '.') return;
          ctx.fillStyle = ch === 's' ? shade : body;
          ctx.fillRect(x + rx, y + ry, 1, 1);
        }),
      );
    }
    ctx.globalAlpha = 1;
  }

  function drawBirds(ctx, w, h, t, darkness) {
    if (darkness > 0.6) return;
    const period = 22000;
    const cycle = Math.floor(t / period);
    const seed = hash(`birds${cycle}`);
    const x0 = ((t % period) / 1000) * 18 - 12;
    if (x0 > w + 12) return;
    const y0 = 10 + (seed % Math.max(1, Math.floor(h * 0.35)));
    const flap = Math.floor(t / 220) % 2;
    ctx.fillStyle = '#1a1c2c';
    for (let b = 0; b < 3; b += 1) {
      const bx = Math.round(x0 - b * 7);
      const by = y0 + (b % 2) * 3 + ((seed >> (b + 3)) % 2);
      if (flap) {
        ctx.fillRect(bx - 1, by - 1, 1, 1);
        ctx.fillRect(bx + 1, by - 1, 1, 1);
        ctx.fillRect(bx, by, 1, 1);
      } else {
        ctx.fillRect(bx - 1, by, 3, 1);
      }
    }
  }

  function draw(ctx, w, h, t, hour) {
    const { colors, darkness } = frameAt(hour);
    const { phase } = lighting(hour);
    const key = `${w}x${h}:${colors.join()}`;
    if (!background || background.key !== key) background = { key, canvas: renderGradient(w, h, colors) };
    ctx.drawImage(background.canvas, 0, 0);
    drawStars(ctx, w, h, t, darkness);
    drawShootingStar(ctx, w, h, t, darkness);
    drawSunAndMoon(ctx, w, h, hour);
    drawClouds(ctx, w, h, t, darkness, phase);
    drawBirds(ctx, w, h, t, darkness);
  }

  window.VillageSky = { draw, lighting };
})();
