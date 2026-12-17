'use strict';

// Sprites pixel-art definidos como texto: cada carácter es un píxel de la paleta.
(() => {
  const INK = '#1a1c2c';

  const STATE_STYLE = {
    working: { color: '#ffcd75', label: 'Working', icon: 'dots' },
    delegating: { color: '#c58cff', label: 'Supervising subagents', icon: 'dots' },
    attention: { color: '#ff8a3d', label: 'Needs attention?', icon: 'bang' },
    waiting: { color: '#41a6f6', label: 'Waiting for you', icon: 'question' },
    done: { color: '#a7f070', label: 'Done', icon: 'check' },
    error: { color: '#ff4d6d', label: 'Error', icon: 'cross' },
    sleeping: { color: '#94b0c2', label: 'Idle', icon: null },
  };

  const SKINS = ['#ffd8b8', '#f2b98f', '#d99b6c', '#a8704a', '#7a4d32'];
  const HAIRS = ['#1a1c2c', '#5d275d', '#b13e53', '#ffcd75', '#566c86', '#f4f4f4', '#8b5a3c'];
  const SHIRTS = ['#41a6f6', '#38b764', '#73eff7', '#b13e53', '#c58cff', '#3b5dc9', '#ffcd75', '#257179'];
  const FLAGS = ['#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#73eff7', '#41a6f6', '#c58cff', '#f4f4f4'];

  const BIOMES = {
    grass: {
      top: ['#41c06f', '#38b764'],
      rim: '#a7f070',
      lip: '#257179',
      left: '#8b5a3c',
      right: '#5c3a2e',
      drip: '#4a2f26',
      flowers: ['#f4f4f4', '#ffcd75', '#ef7d57', '#c58cff', '#73eff7'],
      stem: '#257179',
      tree: 'leafy',
      water: true,
    },
    snow: {
      top: ['#f4f4f4', '#dfe8ee'],
      rim: '#ffffff',
      lip: '#94b0c2',
      left: '#7d8b99',
      right: '#566c86',
      drip: '#c2d3dd',
      flowers: ['#73eff7', '#41a6f6', '#94b0c2'],
      stem: '#c2d3dd',
      tree: 'pine',
      water: true,
    },
    desert: {
      top: ['#ffcd75', '#f6bf63'],
      rim: '#ffe6a8',
      lip: '#d9a05b',
      left: '#c98a4b',
      right: '#9c6334',
      drip: '#7a4a28',
      flowers: ['#ef7d57', '#b13e53', '#f4f4f4'],
      stem: '#d9a05b',
      tree: 'cactus',
      water: false,
    },
    autumn: {
      top: ['#e39257', '#d9824b'],
      rim: '#ffcd75',
      lip: '#a0522d',
      left: '#8b5a3c',
      right: '#5c3a2e',
      drip: '#4a2f26',
      flowers: ['#ffcd75', '#b13e53', '#f4f4f4'],
      stem: '#a0522d',
      tree: 'autumn',
      water: true,
    },
  };

  const HEAD = ['..ooooo..', '.ohhhhho.', 'ohhhhhhho', 'ohsssssho', 'osessseso', 'osrsssrso', '.ossssso.'];
  const HEAD_ASLEEP = ['..ooooo..', '.ohhhhho.', 'ohhhhhhho', 'ohsssssho', 'oeessseeo', 'osrsssrso', '.ossssso.'];
  const HEAD_YAWN = ['..ooooo..', '.ohhhhho.', 'ohhhhhhho', 'ohsssssho', 'oeessseeo', 'osrsesrso', '.osseoss.'];
  const TORSO = ['..obbbo..', '.obbbbbo.', '.sbbbbbs.'];
  const TORSO_ARMS_OUT = ['..obbbo..', '.obbbbbo.', 'sbbbbbbbs'];
  const TORSO_ARMS_UP = ['s.obbbo.s', 'bobbbbbob', '.obbbbbo.'];
  const LEGS = ['..ppppp..', '..pp.pp..', '..kk.kk..'];
  const LEGS_WALK = ['..ppppp..', '.pp...pp.', '.kk...kk.'];
  const LEGS_SIT = ['.kpppppk.'];

  const FRAMES = {
    idle: [...HEAD, ...TORSO, ...LEGS],
    workA: [...HEAD, ...TORSO_ARMS_OUT, ...LEGS],
    workB: [...HEAD, ...TORSO_ARMS_UP, ...LEGS],
    walk: [...HEAD, ...TORSO, ...LEGS_WALK],
    sit: [...HEAD, ...TORSO, ...LEGS_SIT],
    asleep: [...HEAD_ASLEEP, ...TORSO, ...LEGS],
    yawn: [...HEAD_YAWN, ...TORSO, ...LEGS],
    sitYawn: [...HEAD_YAWN, ...TORSO, ...LEGS_SIT],
    stretch: [...HEAD_ASLEEP, ...TORSO_ARMS_UP, ...LEGS],
  };

  // Sombreros: filas superpuestas a la cabeza; `top` es la fila de la cabeza donde empiezan (negativo = encima).
  const HATS = {
    crown: { top: -2, rows: ['..y.y.y..', '..yyyyy..'] },
    safari: { top: -2, rows: ['...KKK...', '..KKKKK..', '.KKNNNKK.', 'KKKKKKKKK'] },
    wizard: { top: -4, rows: ['....W....', '...WW....', '...WVW...', '..WWyWW..', '..WVWWW..', 'WWWWWWWWW'] },
    glasses: { top: 4, rows: ['.LLGGGLL.'] },
  };

  // Objetos que sujetan en la mano; `anchor` es el píxel que coincide con la mano.
  const PROPS = {
    hammerUp: { anchor: [2, 3], rows: ['.mmm.', '.mmm.', '..w..', '..w..'] },
    hammerDown: { anchor: [0, 1], rows: ['...mm', 'wwwmm', '...mm'] },
    magnifier: { anchor: [0, 4], rows: ['..kk.', '.kcck', '.kcck', '.wkk.', 'ww...'] },
    laptopOn: { anchor: [3, 2], rows: ['kkkkkkk', 'kmmmmmk', 'kmmcmmk', 'kkkkkkk', 'mmmmmmm'] },
    laptopOff: { anchor: [3, 2], rows: ['kkkkkkk', 'kmmmmmk', 'kmmmmmk', 'kkkkkkk', 'mmmmmmm'] },
    globeA: { anchor: [0, 2], rows: ['.bbb.', 'bggbb', 'bbggb', 'bgbbb', '.bbb.'] },
    globeB: { anchor: [0, 2], rows: ['.bbb.', 'bbggb', 'gbbgb', 'bbbgg', '.bbb.'] },
    scroll: { anchor: [2, 1], rows: ['.ppp.', 'yprpy', '.ppp.'] },
  };
  const PROP_COLORS = { m: '#94b0c2', w: '#8b5a3c', k: INK, c: '#73eff7', g: '#38b764', b: '#41a6f6', p: '#f4f4f4', y: '#ffcd75', r: '#b13e53' };

  const TREES = {
    leafy: {
      rows: ['..lll..', '.lLlll.', 'llLllll', 'lllllLl', 'lLlllll', '.lllll.', '..lll..', '...t...', '...t...', '..ttt..'],
      colors: { l: '#257179', L: '#38b764', t: '#5c3a2e' },
    },
    pine: {
      rows: ['...s...', '..sls..', '..lll..', '.slllS.', '.lllll.', '..lll..', '.sllls.', 'lllllll', '...t...', '...t...'],
      colors: { l: '#257179', s: '#f4f4f4', S: '#dfe8ee', t: '#5c3a2e' },
    },
    cactus: {
      rows: ['..c..', '..c..', 'c.c..', 'c.c.c', 'ccc.c', '..ccc', '..c..', '..c..', '..c..'],
      colors: { c: '#38b764' },
    },
    autumn: {
      rows: ['..ooo..', '.oOooo.', 'ooOoooo', 'oooooOo', 'oOooooo', '.ooooo.', '..ooo..', '...t...', '...t...', '..ttt..'],
      colors: { o: '#ef7d57', O: '#ffcd75', t: '#5c3a2e' },
    },
  };

  const HOUSE = [
    '....rrr....',
    '...rrrrr.c.',
    '..rrrrrrrc.',
    '.rrrrrrrrr.',
    'rrrrrrrrrrr',
    '.wwwwwwwww.',
    '.wyywwwddw.',
    '.wyywwwddw.',
    '.wwwwwwddw.',
    '.wwwwwwddw.',
  ];

  const ICONS = {
    question: ['.xxx.', 'x...x', '..xx.', '.....', '..x..'],
    bang: ['..x..', '..x..', '..x..', '.....', '..x..'],
    check: ['....x', '...xx', 'x.xx.', 'xxx..', '.x...'],
    cross: ['x...x', '.x.x.', '..x..', '.x.x.', 'x...x'],
    zed: ['xxxx', '..x.', '.x..', 'xxxx'],
  };

  // Gira 90º a la izquierda: el muñeco queda tumbado con la cabeza a la izquierda.
  const rotateLeft = (rows) => {
    const w = rows[0].length;
    return Array.from({ length: w }, (_, y) => rows.map((row) => row[w - 1 - y]).join(''));
  };

  const hash = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const pick = (list, key) => list[hash(String(key)) % list.length];

  const cache = new Map();
  const cached = (key, build) => {
    if (!cache.has(key)) cache.set(key, build());
    return cache.get(key);
  };

  function paint(rows, colors) {
    const canvas = document.createElement('canvas');
    canvas.width = rows[0].length;
    canvas.height = rows.length;
    const g = canvas.getContext('2d');
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const color = colors[ch];
        if (!color) return;
        g.fillStyle = color;
        g.fillRect(x, y, 1, 1);
      });
    });
    return canvas;
  }

  function overlay(grid, rows, top) {
    rows.forEach((row, i) => {
      const y = top + i;
      if (y < 0 || y >= grid.length) return;
      grid[y] = [...grid[y]].map((ch, x) => (row[x] && row[x] !== '.' ? row[x] : ch)).join('');
    });
  }

  // Devuelve el lienzo del muñeco; `bodyTop` indica en qué fila empieza la cabeza (debajo del sombrero).
  function person(frame, look) {
    const key = `${frame}|${look.hat}|${look.skin}|${look.hair}|${look.shirt}|${look.pants}`;
    return cached(key, () => {
      const lying = frame === 'lying';
      const hat = HATS[look.hat];
      const above = hat ? Math.max(0, -hat.top) : 0;
      const grid = [...Array(above).fill('.........'), ...(FRAMES[lying ? 'asleep' : frame] || FRAMES.idle)];
      if (hat) overlay(grid, hat.rows, above + hat.top);
      const sprite = paint(lying ? rotateLeft(grid) : grid, {
        o: INK,
        e: INK,
        h: look.hair,
        s: look.skin,
        r: '#e8846b',
        b: look.shirt,
        p: look.pants,
        k: '#333c57',
        y: '#ffcd75',
        K: '#d9b77a',
        N: '#8b5a3c',
        W: '#5d3a9b',
        V: '#c58cff',
        G: INK,
        L: '#c8f4ff',
      });
      sprite.bodyTop = above;
      return sprite;
    });
  }

  function prop(name) {
    return cached(`prop|${name}`, () => {
      const def = PROPS[name];
      const sprite = paint(def.rows, PROP_COLORS);
      [sprite.ax, sprite.ay] = def.anchor;
      return sprite;
    });
  }

  const tree = (kind) => cached(`tree|${kind}`, () => paint(TREES[kind].rows, TREES[kind].colors));

  const house = (lit) =>
    cached(`house|${lit}`, () => paint(HOUSE, { r: '#b13e53', c: '#566c86', w: '#f4e4c1', y: lit ? '#ffcd75' : '#333c57', d: '#8b5a3c' }));

  function icon(name, color = INK) {
    return cached(`icon|${name}|${color}`, () => paint(ICONS[name], { x: color }));
  }

  window.VillageSprites = { INK, STATE_STYLE, SKINS, HAIRS, SHIRTS, FLAGS, BIOMES, person, prop, tree, house, icon, hash, pick };
})();
