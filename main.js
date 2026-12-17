const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { scanProjects } = require('./src/transcripts');
const { demoSessions } = require('./src/demo');

const POLL_MS = 1500;
const DEMO = process.argv.includes('--demo');
const argValue = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3);
const SNAPSHOT = argValue('snapshot');
// Fuerza una hora del día (0-24) para ver el cielo sin esperar: --hour=19.5
const HOUR = argValue('hour');

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveWindowState(win) {
  if (win.isDestroyed() || SNAPSHOT) return;
  const data = { ...win.getBounds(), pinned: win.isAlwaysOnTop() };
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(data));
  } catch {
    // Sin estado guardado la ventana simplemente vuelve a su sitio por defecto.
  }
}

// Solo reutiliza la posición guardada si sigue cayendo dentro de alguna pantalla.
function visibleBounds(saved) {
  const width = saved.width || 480;
  const height = saved.height || 360;
  if (typeof saved.x !== 'number' || typeof saved.y !== 'number') return { width, height };
  const area = screen.getDisplayMatching({ x: saved.x, y: saved.y, width, height }).workArea;
  const inside = saved.x < area.x + area.width - 40 && saved.y < area.y + area.height - 40 && saved.x + width > area.x + 40 && saved.y >= area.y - 10;
  return inside ? { x: saved.x, y: saved.y, width, height } : { width, height };
}

function createWindow() {
  const saved = loadWindowState();
  const pinned = saved.pinned ?? true;
  const win = new BrowserWindow({
    ...visibleBounds(saved),
    minWidth: 240,
    minHeight: 180,
    frame: false,
    backgroundColor: '#1a1c2c',
    title: 'Agent Village',
    fullscreenable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(pinned, 'floating');
  // Solo existe en macOS y Linux
  if (process.platform !== 'win32') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), HOUR ? { query: { hour: HOUR } } : {});
  win.once('ready-to-show', () => (SNAPSHOT ? win.showInactive() : win.show()));

  let saveTimer;
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(win), 400);
  };
  win.on('move', scheduleSave);
  win.on('resize', scheduleSave);
  win.on('close', () => saveWindowState(win));

  if (SNAPSHOT) {
    win.webContents.on('console-message', (event) => console.log('[renderer]', event.message));
  }
  return win;
}

function startPolling(win) {
  const cache = new Map();
  let lastPayload = '';
  let busy = false;

  const tick = async () => {
    if (busy || win.isDestroyed()) return;
    busy = true;
    try {
      const now = Date.now();
      const sessions = DEMO ? demoSessions(now) : await scanProjects({ cache, now });
      const payload = JSON.stringify(sessions);
      if (payload !== lastPayload) {
        lastPayload = payload;
        win.webContents.send('village:update', { sessions, demo: DEMO });
      }
    } catch (error) {
      console.error('Scan failed:', error);
    } finally {
      busy = false;
    }
  };

  win.webContents.on('did-finish-load', () => {
    lastPayload = '';
    tick();
  });
  const timer = setInterval(tick, POLL_MS);
  win.on('closed', () => clearInterval(timer));
}

function takeSnapshot(win) {
  // Aparta la ventana del cursor para que la captura salga sin tooltip.
  const cursor = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  const { width, height } = win.getBounds();
  win.setPosition(cursor.x > area.x + area.width / 2 ? area.x : area.x + area.width - width, cursor.y > area.y + area.height / 2 ? area.y : area.y + area.height - height);
  const hover = argValue('hover').split(',').map(Number);
  win.webContents.once('did-finish-load', () => {
    if (hover.length === 2 && hover.every(Number.isFinite)) {
      setTimeout(() => win.webContents.sendInputEvent({ type: 'mouseMove', x: hover[0], y: hover[1] }), 1800);
    }
    setTimeout(async () => {
      const image = await win.webContents.capturePage();
      fs.writeFileSync(path.resolve(SNAPSHOT), image.toPNG());
      app.quit();
    }, 2500);
  });
}

app.whenReady().then(() => {
  const win = createWindow();

  ipcMain.handle('village:get-pinned', () => win.isAlwaysOnTop());
  ipcMain.handle('village:toggle-pin', () => {
    win.setAlwaysOnTop(!win.isAlwaysOnTop(), 'floating');
    saveWindowState(win);
    return win.isAlwaysOnTop();
  });
  ipcMain.on('village:close', () => win.close());

  startPolling(win);
  if (SNAPSHOT) takeSnapshot(win);
});

app.on('window-all-closed', () => app.quit());
