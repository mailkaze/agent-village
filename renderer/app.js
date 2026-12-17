'use strict';

(() => {
  const S = window.VillageSprites;
  const Sky = window.VillageSky;

  // Medidas en píxeles lógicos (antes de escalar).
  const TW = 20;
  const TH = 10;
  const DEPTH = 7;
  // Las etiquetas son HTML: su alto se reserva en píxeles de pantalla (dos líneas de VT323 a 16px).
  const LABEL_CSS = 34;
  const PAD = 6;
  const MAX_SCALE = 4;
  const FRAME_MS = 66;
  const WALK_SPEED = 30;
  const ENTER_MS = 1300;
  const LEAVE_MS = 1600;
  const HAND_OVER_MS = 1000;
  const BIOME_KEYS = Object.keys(S.BIOMES);
  const RAINBOW = ['#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#41a6f6', '#c58cff'];
  const hourOverride = Number.parseFloat(new URLSearchParams(window.location.search).get('hour'));

  // Huecos para subagentes, relativos al jefe. Primero los 8 separados a 2 baldosas (las líneas se ven);
  // los de delante y detrás van al final porque el cuerpo tapa la línea.
  const SPACED = [[2, 0], [0, 2], [2, -2], [-2, 2], [0, -2], [-2, 0], [2, 2], [-2, -2]];
  const RING1 = [[1, 0], [0, 1], [1, -1], [-1, 1], [0, -1], [-1, 0], [1, 1], [-1, -1]];
  const RING2_REST = [];
  for (let dx = -2; dx <= 2; dx += 1) {
    for (let dy = -2; dy <= 2; dy += 1) {
      const onRing = Math.max(Math.abs(dx), Math.abs(dy)) === 2;
      if (onRing && !SPACED.some(([sx, sy]) => sx === dx && sy === dy)) RING2_REST.push([dx, dy]);
    }
  }
  const SLOTS = [...SPACED, ...RING2_REST, ...RING1];
  // Baldosas de árboles y casa (relativas al centro) que no usan los primeros subagentes.
  const DECOR = {
    3: { house: [-1, 0], trees: [[1, -1], [-1, 1], [0, -1]] },
    5: { house: [-2, -1], trees: [[1, -2], [-1, 2], [2, 1]] },
  };

  const stage = document.getElementById('stage');
  const canvas = document.getElementById('world');
  const ctx = canvas.getContext('2d');
  const labelsEl = document.getElementById('labels');
  const tooltipEl = document.getElementById('tooltip');
  const emptyEl = document.getElementById('empty');
  const countsEl = document.getElementById('counts');
  const pinBtn = document.getElementById('pin');

  let sessions = [];
  let islands = [];
  let ghosts = [];
  const bornAt = new Map();
  let view = { scale: 2, w: 1, h: 1, camX: 0, camY: 0, worldW: 0, worldH: 0 };
  const pan = { x: 0, y: 0 };
  const actors = new Map();
  const islandCache = new Map();
  let light = { phase: 'night', darkness: 1 };
  let hoveredId = null;
  let pointer = null;
  let drag = null;
  let lastFrame = 0;

  const ease = (p) => 1 - (1 - p) ** 3;
  const clamp01 = (p) => Math.max(0, Math.min(1, p));
  const currentHour = () => {
    if (Number.isFinite(hourOverride)) return hourOverride;
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  };

  // ---------- Disposición del mundo

  const islandSize = (session) => (session && session.subagents.length > 0 ? 5 : 3);
  // Espacio libre sobre la isla para cabezas, bocadillos y banderín.
  const headroomFor = (size) => (size === 3 ? 16 : 22);
  const cellOf = (size) => ({ w: size * TW + PAD * 2, h: headroomFor(size) + size * TH + DEPTH + 2 });
  // Bioma al azar por isla, sin mirar el proyecto: se sortea al verla por primera vez y se mantiene
  // mientras la app siga abierta (la caché de islas lo da por fijo).
  const biomes = new Map();
  const biomeOf = (key) => {
    if (!biomes.has(key)) biomes.set(key, BIOME_KEYS[Math.floor(Math.random() * BIOME_KEYS.length)]);
    return biomes.get(key);
  };

  // Agrupa las sesiones del mismo proyecto para que queden juntas (y unidas por puentes).
  function groupByProject(list) {
    const first = new Map();
    list.forEach((s) => first.set(s.project, Math.min(first.get(s.project) ?? Infinity, s.startedAt)));
    return [...list].sort((a, b) => first.get(a.project) - first.get(b.project) || a.project.localeCompare(b.project) || a.startedAt - b.startedAt);
  }

  function computeLayout() {
    const rect = stage.getBoundingClientRect();
    const list = sessions.length ? sessions : [null];
    const cells = list.map((s) => cellOf(islandSize(s)));
    const pack = (cols) => {
      const rows = [];
      for (let i = 0; i < cells.length; i += cols) {
        const row = cells.slice(i, i + cols);
        rows.push({ start: i, end: i + row.length, w: row.reduce((a, c) => a + c.w, 0), h: Math.max(...row.map((c) => c.h)) });
      }
      const w = Math.max(...rows.map((r) => r.w));
      const h = rows.reduce((a, r) => a + r.h, 0);
      const usableH = Math.max(1, rect.height - rows.length * LABEL_CSS);
      return { rows, w, h, fit: Math.min(rect.width / w, usableH / h) };
    };

    let best = null;
    for (let cols = 1; cols <= list.length; cols += 1) {
      const candidate = pack(cols);
      if (!best || candidate.fit > best.fit) best = candidate;
    }
    // Preferimos una escala entera en píxeles de dispositivo (píxeles regulares), salvo que encoja
    // el mundo más de un 20%: entonces usamos la escala exacta, que sigue siendo nítida.
    const dpr = window.devicePixelRatio || 1;
    const crisp = Math.floor(best.fit * dpr) / dpr;
    const scale = Math.max(1, Math.min(MAX_SCALE, crisp >= best.fit * 0.8 ? crisp : best.fit));
    const labelH = LABEL_CSS / scale;
    const w = Math.max(1, Math.ceil(rect.width / scale));
    const h = Math.max(1, Math.ceil(rect.height / scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${w * scale}px`;
    canvas.style.height = `${h * scale}px`;
    ctx.imageSmoothingEnabled = false;

    view = { ...view, scale, w, h, worldW: best.w, worldH: Math.ceil(best.h + best.rows.length * labelH) };

    // Filas centradas; dentro de cada fila las islas se alinean por abajo para que las etiquetas queden en línea.
    islands = [];
    let rowY = 0;
    best.rows.forEach((row, rowIndex) => {
      let cellX = (best.w - row.w) / 2;
      for (let i = row.start; i < row.end; i += 1) {
        const session = list[i];
        const size = islandSize(session);
        const cell = cells[i];
        const key = session ? session.id : 'empty';
        islands.push({
          session,
          key,
          size,
          row: rowIndex,
          biome: S.BIOMES[biomeOf(key)],
          cellX,
          cellW: cell.w,
          originX: Math.round(cellX + cell.w / 2),
          originY: Math.round(rowY + row.h - cell.h + headroomFor(size)),
          color: S.pick(S.FLAGS, key),
          phase: (S.hash(key) % 628) / 100,
          enterAt: session ? bornAt.get(session.id) ?? 0 : 0,
          dy: 0,
          hidden: 0,
          decor: [],
        });
        cellX += cell.w;
      }
      rowY += row.h + labelH;
    });
    clampPan();
    stage.classList.toggle('draggable', view.worldW > view.w || view.worldH > view.h);
  }

  function clampPan() {
    const axis = (viewSize, worldSize, p) =>
      worldSize <= viewSize ? Math.floor((viewSize - worldSize) / 2) : Math.max(viewSize - worldSize, Math.min(0, p));
    view.camX = axis(view.w, view.worldW, pan.x);
    view.camY = axis(view.h, view.worldH, pan.y);
    pan.x = view.camX;
    pan.y = view.camY;
  }

  // Posición local (respecto al origen de la isla) del centro de una baldosa.
  const local = (gx, gy) => ({ x: ((gx - gy) * TW) / 2, y: ((gx + gy) * TH) / 2 + TH / 2 });

  function hatFor(kind, agentType = '') {
    if (kind === 'lead') return 'crown';
    if (agentType === 'Explore') return 'safari';
    if (agentType === 'Plan') return 'wizard';
    return /review/i.test(agentType) ? 'glasses' : null;
  }

  function makeLook(kind, id, data) {
    return {
      hat: hatFor(kind, data.agentType),
      skin: S.pick(S.SKINS, `${id}skin`),
      hair: S.pick(S.HAIRS, `${id}hair`),
      shirt: kind === 'lead' ? '#ef7d57' : S.pick(S.SHIRTS, data.agentType),
      pants: kind === 'lead' ? '#29366f' : '#333c57',
    };
  }

  // La isla crece con las herramientas usadas: árboles y, en sesiones largas, una casita.
  function decorFor(island, subCount) {
    const { session } = island;
    if (!session) return [];
    const tools = session.toolCount || 0;
    const ageMin = (Date.now() - session.startedAt) / 60000;
    const layout = DECOR[island.size];
    const c = (island.size - 1) / 2;
    const busy = new Set(SLOTS.slice(0, subCount).map(([dx, dy]) => `${dx},${dy}`));
    const free = ([dx, dy]) => !busy.has(`${dx},${dy}`);
    const trees = tools >= 200 ? 3 : tools >= 100 ? 2 : tools >= 40 ? 1 : 0;
    const items = layout.trees
      .slice(0, trees)
      .filter(free)
      .map(([dx, dy]) => ({ type: 'tree', ...local(c + dx, c + dy) }));
    if ((tools >= 300 || ageMin >= 120) && free(layout.house)) items.push({ type: 'house', ...local(c + layout.house[0], c + layout.house[1]) });
    return items.map((item) => ({ ...item, island }));
  }

  function syncActors() {
    const seen = new Set();
    const upsert = (id, kind, session, data, island, slot, lead) => {
      seen.add(id);
      let actor = actors.get(id);
      if (!actor) {
        actor = { id, kind, x: lead.x, y: lead.y, moving: false, delivery: null, look: makeLook(kind, id, data) };
        actors.set(id, actor);
      } else if (kind === 'sub' && data.state === 'done' && actor.data.state !== 'done') {
        actor.delivery = { phase: 'toLead' };
      }
      if (data.state !== 'done') actor.delivery = null;
      Object.assign(actor, { session, data, island, slotX: slot.x, slotY: slot.y, leadX: lead.x, leadY: lead.y });
    };

    for (const island of islands) {
      const { session } = island;
      if (!session) continue;
      const c = (island.size - 1) / 2;
      const leadPos = local(c, c);
      upsert(`lead:${session.id}`, 'lead', session, session, island, leadPos, leadPos);
      const visible = session.subagents.slice(0, SLOTS.length);
      visible.forEach((agent, i) => {
        const [dx, dy] = SLOTS[i];
        upsert(`sub:${session.id}:${agent.id}`, 'sub', session, agent, island, local(c + dx, c + dy), leadPos);
      });
      island.hidden = session.subagents.length - visible.length;
      island.decor = decorFor(island, visible.length);
    }
    for (const id of [...actors.keys()]) if (!seen.has(id)) actors.delete(id);
    if (hoveredId && !actors.has(hoveredId)) hoveredId = null;
  }

  function relayout() {
    computeLayout();
    syncActors();
    renderLabels();
  }

  // ---------- Movimiento y entrega de resultados

  function targetOf(actor) {
    if (actor.delivery && actor.delivery.phase !== 'back') {
      const dx = actor.slotX - actor.leadX;
      const dy = actor.slotY - actor.leadY;
      const len = Math.hypot(dx, dy) || 1;
      return { x: actor.leadX + (dx / len) * 9, y: actor.leadY + (dy / len) * 9 };
    }
    return { x: actor.slotX, y: actor.slotY };
  }

  function step(dt, t) {
    for (const actor of actors.values()) {
      const target = targetOf(actor);
      const dx = target.x - actor.x;
      const dy = target.y - actor.y;
      const dist = Math.hypot(dx, dy);
      const move = WALK_SPEED * dt;
      if (dist <= move) {
        actor.x = target.x;
        actor.y = target.y;
        actor.moving = false;
      } else {
        actor.x += (dx / dist) * move;
        actor.y += (dy / dist) * move;
        actor.moving = true;
      }
      const d = actor.delivery;
      if (!d) continue;
      if (d.phase === 'toLead' && !actor.moving) actor.delivery = { phase: 'handing', until: t + HAND_OVER_MS };
      else if (d.phase === 'handing' && t >= d.until) actor.delivery = { phase: 'back' };
      else if (d.phase === 'back' && !actor.moving) actor.delivery = null;
    }
  }

  // ---------- Dibujo

  const px = (x, y, color, w = 1, h = 1) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  };

  // Cuerpo de la isla (baldosas, laterales y flores) pre-renderizado: solo cambia al crecer la isla.
  function islandBody(island) {
    const flowers = island.session ? Math.min(4, Math.floor((island.session.toolCount || 0) / 25)) : 0;
    const key = `${island.key}:${island.size}:${flowers}`;
    if (islandCache.has(key)) return islandCache.get(key);
    const { biome } = island;
    const n = island.size;
    const w = n * TW;
    const top = n * TH;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = top + DEPTH + 4;
    const g = c.getContext('2d');
    const dot = (x, y, color, ww = 1, hh = 1) => {
      g.fillStyle = color;
      g.fillRect(Math.round(x), Math.round(y), ww, hh);
    };
    const ox = w / 2;
    const bottomEdge = (x) => (x < ox ? top / 2 + x / 2 : top - (x - ox) / 2);
    const topEdge = (x) => (x < ox ? top / 2 - x / 2 : (x - ox) / 2);

    for (let x = 0; x < w; x += 1) {
      const y = Math.floor(bottomEdge(x + 0.5));
      dot(x, y, x < ox ? biome.left : biome.right, 1, DEPTH);
      dot(x, y, biome.lip);
      const drip = S.hash(`${key}drip${x}`) % 7;
      if (drip < 3) dot(x, y + DEPTH, biome.drip, 1, drip + 1);
    }

    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const cx = ox + ((gx - gy) * TW) / 2;
        const ty = ((gx + gy) * TH) / 2;
        const center = gx === (n - 1) / 2 && gy === (n - 1) / 2;
        const fill = center ? '#94b0c2' : biome.top[(gx + gy) % 2];
        for (let y = 0; y < TH; y += 1) {
          const d = y < TH / 2 ? y : TH - 1 - y;
          const half = (d + 1) * 2;
          dot(cx - half, ty + y, fill, half * 2, 1);
          if (center && half > 4) dot(cx - half + 3, ty + y, '#c2d3dd', (half - 3) * 2, 1);
        }
        if (center) continue;
        // Cuantas más herramientas usadas, más flores.
        for (let k = 0; k < 2; k += 1) {
          const seed = S.hash(`${island.key}flower${gx},${gy},${k}`);
          if (!(k === 0 ? seed % 3 === 0 : (seed >> 5) % 6 < flowers)) continue;
          const fx = cx + ((seed >> 4) % 11) - 5;
          const fy = ty + 3 + ((seed >> 9) % 4);
          dot(fx, fy + 1, biome.stem);
          dot(fx, fy, biome.flowers[(seed >> 13) % biome.flowers.length]);
        }
      }
    }
    for (let x = 0; x < w; x += 1) dot(x, Math.floor(topEdge(x + 0.5)), biome.rim);

    islandCache.set(key, c);
    return c;
  }

  function drawRainbow(island) {
    const { session } = island;
    if (!session || !session.subagents.length || !session.subagents.every((a) => a.state === 'done')) return;
    const cx = view.camX + island.originX;
    const cy = view.camY + island.originY + (island.size * TH) / 2 + island.dy;
    const radius = (island.size * TW) / 2 + 2;
    ctx.globalAlpha = 0.75;
    RAINBOW.forEach((color, i) => {
      const r = radius - i;
      const steps = r * 4;
      for (let k = 0; k <= steps; k += 1) {
        const a = Math.PI + (Math.PI * k) / steps;
        px(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.8, color);
      }
    });
    ctx.globalAlpha = 1;
  }

  function corner(island, side) {
    const half = (island.size * TW) / 2;
    return {
      x: view.camX + island.originX + (side === 'right' ? half - 1 : -half + 1),
      y: view.camY + island.originY + (island.size * TH) / 2 + island.dy,
    };
  }

  // Puente de cuerda entre islas contiguas del mismo proyecto en la misma fila.
  function drawBridges() {
    for (let i = 1; i < islands.length; i += 1) {
      const a = islands[i - 1];
      const b = islands[i];
      if (!a.session || !b.session || a.session.project !== b.session.project || a.row !== b.row) continue;
      const p = corner(a, 'right');
      const q = corner(b, 'left');
      const steps = Math.max(1, Math.round(q.x - p.x));
      for (let k = 0; k <= steps; k += 1) {
        const s = k / steps;
        const x = p.x + (q.x - p.x) * s;
        const y = p.y + (q.y - p.y) * s;
        const sag = Math.sin(Math.PI * s);
        px(x, y - 4 + sag * 2, '#d9b77a');
        if (k % 3 === 2) continue;
        px(x, y + sag * 3, '#8b5a3c');
        px(x, y + 1 + sag * 3, '#5c3a2e');
      }
      [p, q].forEach((end) => px(end.x, end.y - 4, '#5c3a2e', 1, 5));
    }
  }

  function drawWaterfall(island, t) {
    if (!island.biome.water) return;
    const half = (island.size * TW) / 2;
    const top = island.size * TH;
    const side = S.hash(island.key) % 2 ? 1 : -1;
    const f = 0.55;
    const x0 = Math.round(view.camX + island.originX + side * f * half);
    const y0 = Math.round(view.camY + island.originY + top - (f * top) / 2 + island.dy);
    const fall = DEPTH + 16;
    for (let y = -1; y < fall; y += 1) {
      ctx.globalAlpha = y > fall - 8 ? (fall - y) / 8 : 0.95;
      for (let x = 0; x < 2; x += 1) {
        const flow = Math.floor(y - t / 70 + x * 2) % 4;
        px(x0 + x * side, y0 + y, (flow + 4) % 4 < 2 ? '#73eff7' : '#41a6f6');
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawIsland(island, t) {
    const enter = island.enterAt ? clamp01((t - island.enterAt) / ENTER_MS) : 1;
    island.dy = Math.round(Math.sin(t / 1400 + island.phase)) - Math.round((1 - ease(enter)) * 70);
    const body = islandBody(island);
    ctx.drawImage(body, Math.round(view.camX + island.originX - body.width / 2), Math.round(view.camY + island.originY + island.dy));
    drawWaterfall(island, t);

    // Banderín con el color de la sesión en la esquina trasera.
    const fx = Math.round(view.camX + island.originX);
    const fy = Math.round(view.camY + island.originY + island.dy + 2);
    px(fx, fy - 10, '#5c3a2e', 1, 11);
    const wave = Math.floor(t / 400 + island.phase) % 2;
    px(fx + 1, fy - 10, island.color, 4, 3);
    px(fx + 4, fy - 10 + wave * 2, '#1a1c2c', 1, 1);
  }

  function feet(actor) {
    const { island } = actor;
    return {
      x: Math.round(view.camX + island.originX + actor.x),
      y: Math.round(view.camY + island.originY + actor.y + island.dy),
    };
  }

  function drawLink(sub, t) {
    const lead = actors.get(`lead:${sub.session.id}`);
    if (!lead) return;
    const a = feet(lead);
    const b = feet(sub);
    const style = S.STATE_STYLE[sub.data.state] || S.STATE_STYLE.working;
    const done = sub.data.state === 'done' || sub.data.state === 'sleeping';
    const points = [];
    let x = a.x;
    let y = a.y;
    const dx = Math.abs(b.x - a.x);
    const dy = -Math.abs(b.y - a.y);
    const sx = a.x < b.x ? 1 : -1;
    const sy = a.y < b.y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      points.push([x, y]);
      if (x === b.x && y === b.y) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
    // Sombra de 1px debajo para que la línea destaque sobre el suelo.
    ctx.globalAlpha = 0.35;
    points.forEach(([lx, ly], i) => i % 2 === 0 && px(lx, ly + 1, '#1a1c2c'));
    ctx.globalAlpha = done ? 0.55 : 0.9;
    points.forEach(([lx, ly], i) => i % 2 === 0 && px(lx, ly, done ? '#94b0c2' : style.color));
    ctx.globalAlpha = 1;
    if (!done && points.length > 4) {
      const phase = (t / 1100 + (S.hash(sub.id) % 100) / 100) % 1;
      const [qx, qy] = points[Math.floor(phase * (points.length - 1))];
      px(qx - 1, qy - 1, '#f4f4f4', 2, 2);
    }
  }

  // Bostezo o estiramiento ocasional mientras esperan.
  function idleAnim(actor, t) {
    const seed = S.hash(actor.id);
    const cycle = 9000 + (seed % 5) * 1000;
    if ((t + (seed % 4000)) % cycle > 1400) return null;
    return Math.floor((t + (seed % 4000)) / cycle) % 2 ? 'yawn' : 'stretch';
  }

  function propFor(actor, t) {
    if (actor.delivery && actor.delivery.phase !== 'back') return { name: 'scroll', center: true };
    if (actor.moving || !['working', 'attention'].includes(actor.data.state)) return null;
    const tool = actor.data.tool || '';
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return { name: Math.floor(t / 200) % 2 ? 'hammerUp' : 'hammerDown' };
    if (/^(Read|Grep|Glob)$/.test(tool)) return { name: 'magnifier', dx: Math.floor(t / 400) % 2 };
    if (tool === 'Bash') return { name: Math.floor(t / 300) % 2 ? 'laptopOn' : 'laptopOff', center: true };
    if (/^Web(Fetch|Search)$/.test(tool)) return { name: Math.floor(t / 250) % 2 ? 'globeA' : 'globeB' };
    return null;
  }

  function frameFor(actor, t, prop) {
    const beat = (ms) => Math.floor(t / ms);
    if (actor.moving) return { frame: beat(140) % 2 ? 'walk' : 'idle', lift: 0 };
    if (actor.delivery) return { frame: 'idle', lift: 0 };
    switch (actor.data.state) {
      case 'working':
        if (prop) return { frame: 'idle', lift: 0 };
        return { frame: beat(220) % 2 ? 'workA' : 'workB', lift: beat(220) % 2 };
      case 'delegating':
        return { frame: beat(520) % 2 ? 'workA' : 'idle', lift: 0 };
      case 'attention':
        return { frame: 'idle', lift: beat(140) % 6 < 2 ? 2 : 0 };
      case 'waiting':
        return { frame: idleAnim(actor, t) || 'idle', lift: beat(900) % 2 };
      case 'done':
        return { frame: idleAnim(actor, t) ? 'sitYawn' : 'sit', lift: 0 };
      case 'sleeping':
        return { frame: 'lying', lift: 0 };
      default:
        return { frame: 'idle', lift: 0 };
    }
  }

  function drawRing(x, y, color, alpha) {
    ctx.globalAlpha = alpha;
    for (let i = 0; i < 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      px(x + Math.round(Math.cos(a) * 6), y + Math.round(Math.sin(a) * 3), color);
    }
    ctx.globalAlpha = 1;
  }

  function drawActor(actor, t) {
    const f = feet(actor);
    const state = actor.data.state;
    const style = S.STATE_STYLE[state] || S.STATE_STYLE.working;
    const prop = propFor(actor, t);
    const { frame, lift } = frameFor(actor, t, prop);
    const sprite = S.person(frame, actor.look);

    ctx.globalAlpha = 0.45;
    px(f.x - 3, f.y - 1, '#1a1c2c', 7, 3);
    px(f.x - 4, f.y, '#1a1c2c', 9, 1);
    ctx.globalAlpha = 1;

    const pulse = state === 'working' || state === 'attention' || state === 'error' ? 0.45 + 0.4 * Math.abs(Math.sin(t / 300)) : 0.6;
    drawRing(f.x, f.y, actor.id === hoveredId ? '#f4f4f4' : style.color, actor.id === hoveredId ? 1 : pulse);

    const lying = frame === 'lying';
    const sx = f.x - Math.floor(sprite.width / 2);
    const sy = lying ? f.y - sprite.height + 2 : f.y - sprite.height - lift;
    ctx.drawImage(sprite, sx, sy);
    if (prop) {
      const image = S.prop(prop.name);
      const handX = sx + (prop.center ? 4 : 7) + (prop.dx || 0);
      const handY = sy + sprite.bodyTop + 9;
      ctx.drawImage(image, handX - image.ax, handY - image.ay);
    }
    actor.hit = { x: sx - 1, y: sy - 1, w: sprite.width + 2, h: sprite.height + 2, depth: f.y };
    actor.head = { x: f.x, y: sy };
  }

  function drawDecor(item, t) {
    const x = Math.round(view.camX + item.island.originX + item.x);
    const y = Math.round(view.camY + item.island.originY + item.y + item.island.dy);
    const sprite = item.type === 'house' ? S.house(light.darkness > 0.5) : S.tree(item.island.biome.tree);
    ctx.globalAlpha = 0.35;
    px(x - 4, y, '#1a1c2c', 9, 1);
    ctx.globalAlpha = 1;
    ctx.drawImage(sprite, x - Math.floor(sprite.width / 2), y - sprite.height + 1);
    if (item.type === 'house') {
      // Humo de la chimenea.
      for (let k = 0; k < 3; k += 1) {
        const p = (t / 1600 + k / 3) % 1;
        ctx.globalAlpha = 0.6 * (1 - p);
        px(x + 3 + Math.round(Math.sin(p * 6 + k) * 1.5), y - sprite.height - 1 - p * 9, '#c2d3dd');
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawBubble(x, y, style, t) {
    if (style.icon === 'bang' && Math.floor(t / 260) % 4 === 0) return;
    px(x + 1, y, '#1a1c2c', 7, 1);
    px(x + 1, y + 8, '#1a1c2c', 7, 1);
    px(x, y + 1, '#1a1c2c', 1, 7);
    px(x + 8, y + 1, '#1a1c2c', 1, 7);
    px(x + 1, y + 1, style.color, 7, 7);
    px(x + 3, y + 9, '#1a1c2c', 2, 1);
    px(x + 4, y + 10, '#1a1c2c', 1, 1);
    if (style.icon === 'dots') {
      const count = Math.floor(t / 280) % 4;
      for (let i = 0; i < count; i += 1) px(x + 2 + i * 2, y + 4, '#1a1c2c');
    } else if (style.icon) {
      ctx.drawImage(S.icon(style.icon), x + 2, y + 2);
    }
  }

  function drawOverlay(actor, t) {
    if (!actor.head || actor.delivery) return;
    const state = actor.data.state;
    const style = S.STATE_STYLE[state] || S.STATE_STYLE.working;
    const seed = (S.hash(actor.id) % 100) / 100;
    const { x, y } = actor.head;

    if (state === 'sleeping') {
      for (let k = 0; k < 2; k += 1) {
        const p = (t / 1800 + seed + k * 0.5) % 1;
        ctx.globalAlpha = 1 - p;
        ctx.drawImage(S.icon('zed', '#f4f4f4'), Math.round(x + 2 + p * 5), Math.round(y - 4 - p * 10));
      }
      ctx.globalAlpha = 1;
      return;
    }
    if (actor.moving) return;
    if (actor.kind === 'sub' && state === 'done') {
      ctx.drawImage(S.icon('check', style.color), x - 2, y - 7);
      return;
    }
    if (state === 'working') {
      for (let k = 0; k < 2; k += 1) {
        const p = (t / 900 + seed + k * 0.5) % 1;
        const sx = x - 6 + (S.hash(`${actor.id}${k}${Math.floor(t / 900 + seed + k * 0.5)}`) % 13);
        ctx.globalAlpha = 1 - p;
        px(sx, y + 2 - p * 8, k ? '#f4f4f4' : '#ffcd75');
      }
      ctx.globalAlpha = 1;
    }
    // Los subagentes solo llevan bocadillo cuando necesitan algo, para no saturar la isla.
    if (actor.kind === 'lead' || state === 'attention' || state === 'error') drawBubble(x - 4, y - 12, style, t);
  }

  const RAIN_CLOUD = ['...xxxx.....', '.xxxxxxxxx..', 'xxxxxxxxxxxx', '.ssssssssss.'];

  // Clima sobre la isla: nubecita con lluvia si el jefe tiene un error, mariposas si está activa, luciérnagas de noche.
  function drawIslandLife(island, t) {
    const { session } = island;
    if (!session) return;
    const c = (island.size - 1) / 2;
    const lead = local(c, c);
    const baseX = view.camX + island.originX;
    const baseY = view.camY + island.originY + island.dy;

    if (session.state === 'error') {
      const cx = Math.round(baseX - 6 + Math.sin(t / 1500) * 2);
      const cy = Math.round(baseY + lead.y - 17 - 22);
      RAIN_CLOUD.forEach((row, ry) =>
        [...row].forEach((ch, rx) => ch !== '.' && px(cx + rx, cy + ry, ch === 's' ? '#566c86' : '#94b0c2')),
      );
      for (let i = 0; i < 5; i += 1) {
        const p = (t / 450 + i * 0.37) % 1;
        ctx.globalAlpha = 1 - p * 0.6;
        px(cx + 2 + i * 2, cy + 4 + p * 12, '#73eff7', 1, 2);
      }
      ctx.globalAlpha = 1;
    }

    const half = (island.size * TW) / 2;
    if (light.darkness < 0.6 && ['working', 'delegating'].includes(session.state)) {
      for (let i = 0; i < 2; i += 1) {
        const seed = S.hash(`${island.key}fly${i}`);
        const bx = baseX + Math.sin(t / 1700 + i * 2.4) * half * 0.6;
        const by = baseY + (island.size * TH) / 2 - 10 + Math.cos(t / 1100 + i) * 6;
        const color = island.biome.flowers[seed % island.biome.flowers.length];
        if (Math.floor(t / 160 + i) % 2) {
          px(bx - 1, by, color);
          px(bx + 1, by, color);
        } else {
          px(bx, by - 1, color);
        }
        px(bx, by, '#1a1c2c');
      }
    }

    if (light.darkness > 0.6) {
      for (let i = 0; i < 3; i += 1) {
        const glow = 0.5 + 0.5 * Math.sin(t / 500 + i * 2.1);
        const fx = baseX + Math.sin(t / 2300 + i * 2.1) * half * 0.8;
        const fy = baseY + (island.size * TH) / 2 - 8 + Math.cos(t / 1900 + i * 1.3) * 8;
        ctx.globalAlpha = 0.3 * glow;
        px(fx - 1, fy - 1, '#d4ff70', 3, 3);
        ctx.globalAlpha = 0.6 + 0.4 * glow;
        px(fx, fy, '#f6ffb0');
      }
      ctx.globalAlpha = 1;
    }
  }

  // Sesiones que acaban de desaparecer: su isla se aleja flotando hacia arriba.
  function drawGhosts(t) {
    ghosts = ghosts.filter((g) => t - g.leftAt < LEAVE_MS);
    for (const ghost of ghosts) {
      const p = clamp01((t - ghost.leftAt) / LEAVE_MS);
      const { island } = ghost;
      island.dy = -Math.round(ease(p) * 80);
      ctx.globalAlpha = 1 - p;
      const body = islandBody(island);
      ctx.drawImage(body, Math.round(view.camX + island.originX - body.width / 2), Math.round(view.camY + island.originY + island.dy));
      ghost.crew.forEach((actor) => {
        const f = feet(actor);
        const sprite = S.person(actor.data.state === 'sleeping' ? 'lying' : 'idle', actor.look);
        ctx.drawImage(sprite, f.x - Math.floor(sprite.width / 2), f.y - sprite.height);
      });
      ctx.globalAlpha = 1;
    }
  }

  function draw(t) {
    const hour = currentHour();
    light = Sky.lighting(hour);
    Sky.draw(ctx, view.w, view.h, t, hour);
    islands.forEach((island) => {
      const enter = island.enterAt ? clamp01((t - island.enterAt) / ENTER_MS) : 1;
      island.dy = Math.round(Math.sin(t / 1400 + island.phase)) - Math.round((1 - ease(enter)) * 70);
      drawRainbow(island);
    });
    drawBridges();
    islands.forEach((island) => drawIsland(island, t));
    drawGhosts(t);

    // De noche se oscurece el escenario; los muñecos se dibujan después para que sigan leyéndose bien.
    if (light.darkness > 0) {
      ctx.globalAlpha = light.darkness * 0.3;
      px(0, 0, '#0d0e1f', view.w, view.h);
      ctx.globalAlpha = 1;
    }

    const list = [...actors.values()];
    list.filter((a) => a.kind === 'sub').forEach((a) => drawLink(a, t));
    const things = [
      ...list.map((a) => ({ depth: a.island.originY + a.y, draw: () => drawActor(a, t) })),
      ...islands.flatMap((island) => island.decor.map((item) => ({ depth: island.originY + item.y, draw: () => drawDecor(item, t) }))),
    ];
    things.sort((a, b) => a.depth - b.depth).forEach((thing) => thing.draw());
    list.forEach((a) => drawOverlay(a, t));
    islands.forEach((island) => drawIslandLife(island, t));
  }

  function loop(t) {
    requestAnimationFrame(loop);
    if (t - lastFrame < FRAME_MS) return;
    const dt = Math.min(0.25, (t - lastFrame) / 1000);
    lastFrame = t;
    step(dt, t);
    draw(t);
    if (pointer && !drag) updateHover();
  }

  // ---------- Interfaz HTML (etiquetas, contadores, tooltip)

  const node = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  };

  function renderLabels() {
    const now = performance.now();
    labelsEl.replaceChildren(
      ...islands
        .filter((island) => island.session)
        .map((island) => {
          const { session } = island;
          const label = node('div', 'island-label');
          const project = node('span', 'project', session.project);
          project.style.color = island.color;
          const extra = island.hidden ? ` (+${island.hidden})` : '';
          label.append(project, node('span', 'title', `${session.title}${extra}`));
          label.style.left = `${(view.camX + island.cellX + island.cellW / 2) * view.scale}px`;
          label.style.top = `${(view.camY + island.originY + island.size * TH + DEPTH + 3) * view.scale}px`;
          label.style.maxWidth = `${island.cellW * view.scale - 4}px`;
          const wait = island.enterAt + ENTER_MS - now;
          if (wait > 0) label.style.animation = `label-in 0.4s ${Math.round(wait)}ms both`;
          return label;
        }),
    );
  }

  function renderCounts() {
    const everyone = sessions.flatMap((s) => [s, ...s.subagents]);
    const groups = [
      ['working', ['working', 'delegating'], 'working'],
      ['attention', ['attention'], 'need attention'],
      ['waiting', ['waiting'], 'waiting for you'],
      ['done', ['done'], 'done'],
      ['error', ['error'], 'with errors'],
    ];
    countsEl.replaceChildren(
      ...groups
        .map(([key, states, label]) => {
          const n = everyone.filter((x) => states.includes(x.state)).length;
          if (!n) return null;
          const chip = node('span', 'chip');
          chip.title = `${n} ${label}`;
          const swatch = node('i');
          swatch.style.background = S.STATE_STYLE[key].color;
          chip.append(swatch, document.createTextNode(String(n)));
          return chip;
        })
        .filter(Boolean),
    );
  }

  const ago = (ms) => {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 5) return 'just now';
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`;
  };

  const shortModel = (model) => {
    const m = /claude-([a-z]+)-(\d+)-(\d+)/.exec(model || '');
    return m ? `${m[1]} ${m[2]}.${m[3]}` : model;
  };

  const field = (label, text) => {
    const el = node('div', 'tt-field');
    el.append(node('b', null, `${label}: `), document.createTextNode(text));
    return el;
  };

  function renderTooltip() {
    const actor = hoveredId && actors.get(hoveredId);
    if (!actor) {
      tooltipEl.hidden = true;
      return;
    }
    const d = actor.data;
    const style = S.STATE_STYLE[d.state] || S.STATE_STYLE.working;
    const lead = actor.kind === 'lead';
    const rows = [
      node('div', 'tt-title', lead ? d.title : d.description),
      node('div', 'tt-sub', lead ? [d.project, d.branch].filter(Boolean).join(' · ') : `${d.agentType} subagent of “${actor.session.title}”`),
    ];
    const state = node('div', 'tt-state');
    state.append(node('span', 'dot'), document.createTextNode(`${style.label} · ${ago(d.lastActivityAt)}`));
    state.firstChild.style.background = style.color;
    rows.push(state, node('div', 'tt-activity', d.activity));
    if (lead && d.lastPrompt) rows.push(field('Task', d.lastPrompt));
    if (d.lastText) rows.push(field('Last said', d.lastText));
    if (d.recent && d.recent.length) rows.push(field('Recent', d.recent.slice(-4).join('  ›  ')));
    if (lead && d.subagents.length) {
      const tally = {};
      d.subagents.forEach((a) => (tally[a.state] = (tally[a.state] || 0) + 1));
      rows.push(field('Subagents', Object.entries(tally).map(([k, n]) => `${n} ${S.STATE_STYLE[k].label.toLowerCase()}`).join(', ')));
    }
    if (d.model) rows.push(node('div', 'tt-model', shortModel(d.model)));
    tooltipEl.replaceChildren(...rows);
    tooltipEl.style.setProperty('--accent', style.color);
    tooltipEl.hidden = false;
    positionTooltip();
  }

  function positionTooltip() {
    if (tooltipEl.hidden || !pointer) return;
    const rect = stage.getBoundingClientRect();
    const tw = tooltipEl.offsetWidth;
    const th = tooltipEl.offsetHeight;
    let x = pointer.x - rect.left + 14;
    let y = pointer.y - rect.top + 14;
    if (x + tw > rect.width - 4) x = Math.max(4, pointer.x - rect.left - tw - 10);
    if (y + th > rect.height - 4) y = Math.max(4, pointer.y - rect.top - th - 10);
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function updateHover() {
    const rect = canvas.getBoundingClientRect();
    const lx = (pointer.x - rect.left) / view.scale;
    const ly = (pointer.y - rect.top) / view.scale;
    let best = null;
    for (const actor of actors.values()) {
      const h = actor.hit;
      if (h && lx >= h.x && lx < h.x + h.w && ly >= h.y && ly < h.y + h.h && (!best || h.depth > best.hit.depth)) best = actor;
    }
    const id = best ? best.id : null;
    if (id !== hoveredId) {
      hoveredId = id;
      renderTooltip();
    } else {
      positionTooltip();
    }
  }

  stage.addEventListener('mousemove', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (drag) {
      pan.x = drag.panX + (e.clientX - drag.x) / view.scale;
      pan.y = drag.panY + (e.clientY - drag.y) / view.scale;
      clampPan();
      renderLabels();
      return;
    }
    updateHover();
  });
  stage.addEventListener('mouseleave', () => {
    pointer = null;
    drag = null;
    hoveredId = null;
    renderTooltip();
  });
  stage.addEventListener('mousedown', (e) => {
    if (stage.classList.contains('draggable')) drag = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  });
  window.addEventListener('mouseup', () => (drag = null));

  new ResizeObserver(relayout).observe(stage);
  setInterval(() => !tooltipEl.hidden && renderTooltip(), 1000);

  function applyUpdate(next) {
    const now = performance.now();
    const nextIds = new Set(next.map((s) => s.id));
    for (const island of islands) {
      if (!island.session || nextIds.has(island.session.id)) continue;
      const crew = [...actors.values()].filter((a) => a.session.id === island.session.id).map((a) => ({ ...a }));
      ghosts.push({ island, crew, leftAt: now });
      bornAt.delete(island.session.id);
    }
    next.forEach((s) => !bornAt.has(s.id) && bornAt.set(s.id, now));
    sessions = groupByProject(next);
    relayout();
    renderCounts();
    emptyEl.hidden = sessions.length > 0;
    renderTooltip();
  }

  const bridge = window.village;
  if (bridge) {
    bridge.onUpdate(({ sessions: next }) => applyUpdate(next));
    bridge.getPinned().then((on) => pinBtn.classList.toggle('on', on));
    pinBtn.addEventListener('click', async () => pinBtn.classList.toggle('on', await bridge.togglePin()));
    document.getElementById('close').addEventListener('click', () => bridge.close());
  }

  relayout();
  emptyEl.hidden = false;
  requestAnimationFrame(loop);
})();
