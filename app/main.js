// Song CSI: main process. Window, menus, the song library on disk and the stem separation engine.
// Made by witheringtodeath_.
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, net, nativeTheme, session, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const APP_NAME = 'Song CSI', AUTHOR = 'witheringtodeath_';
app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.witheringtodeath.songcsi');
// On Windows the engine (Python, PyTorch, model weights) is 2 GB+, so it lives in %LOCALAPPDATA%
// instead of the roaming profile. macOS keeps its Application Support folder.
const BASE_DIR = isWin ? (process.env.LOCALAPPDATA || app.getPath('appData')) : app.getPath('appData');
// The app used to be called Tab Lifter. Carry its library, engine and settings over, once.
(function migrateFromTabLifter() {
  const now = path.join(BASE_DIR, APP_NAME), old = path.join(BASE_DIR, 'Tab Lifter');
  try {
    if (fs.existsSync(path.join(old, 'library')) && !fs.existsSync(path.join(now, 'library'))) {
      if (!fs.existsSync(now)) fs.renameSync(old, now);
      else for (const d of ['library', 'engine', 'Local Storage', 'prefs.json']) { const a = path.join(old, d), b = path.join(now, d); if (fs.existsSync(a) && !fs.existsSync(b)) fs.renameSync(a, b); }
    }
  } catch (e) { console.error('migration', e); }
  app.setPath('userData', now);
})();
const DATA = app.getPath('userData');
const PREFS = path.join(DATA, 'prefs.json');
const THEMES = ['normal', 'light', 'neon'];
let prefs = {}; try { prefs = JSON.parse(fs.readFileSync(PREFS, 'utf8')); } catch (e) {}
const themeSource = t => t === 'light' ? 'light' : 'dark';
nativeTheme.themeSource = themeSource(THEMES.includes(prefs.theme) ? prefs.theme : 'normal');
let lang = ['en', 'es'].includes(prefs.lang) ? prefs.lang : 'en';
const MENU_ES = {
  'File': 'Archivo', 'Open Song…': 'Abrir canción…', 'Export Audio…': 'Exportar audio…',
  'Export Chart as Text…': 'Exportar partitura como texto…', 'Show Library in Explorer': 'Mostrar biblioteca en el Explorador',
  'Show Library in Finder': 'Mostrar biblioteca en Finder', 'Edit': 'Editar', 'Playback': 'Reproducción',
  'Play / Pause': 'Reproducir / Pausar', 'Back 5 Seconds': 'Retroceder 5 segundos', 'Forward 5 Seconds': 'Avanzar 5 segundos',
  'Toggle Loop': 'Activar/desactivar bucle', 'Loop Current Bar': 'Repetir compás actual', 'Record': 'Grabar',
  'Input Settings…': 'Configuración de entrada…', 'Split into Instruments': 'Separar en instrumentos',
  'Tools': 'Herramientas', 'Tuner': 'Afinador', 'View': 'Ver', 'Toggle Sidebar': 'Mostrar/ocultar barra lateral',
  'Zoom Timeline In': 'Acercar línea de tiempo', 'Zoom Timeline Out': 'Alejar línea de tiempo', 'Theme': 'Tema',
  'Light': 'Claro', 'Neon': 'Neón', 'Window': 'Ventana', 'Help': 'Ayuda', 'About Song CSI': 'Acerca de Song CSI',
  'Quit': 'Salir', 'Close': 'Cerrar', 'About': 'Acerca de', 'Services': 'Servicios', 'Hide': 'Ocultar',
  'Hide Others': 'Ocultar otros', 'Unhide': 'Mostrar todos', 'Toggle Full Screen': 'Pantalla completa',
  'Minimize': 'Minimizar', 'Zoom': 'Zoom', 'Bring All to Front': 'Traer todo al frente',
  'Undo': 'Deshacer', 'Redo': 'Rehacer', 'Cut': 'Cortar', 'Copy': 'Copiar', 'Paste': 'Pegar', 'Select All': 'Seleccionar todo',
};
const mt = s => lang === 'es' ? (MENU_ES[s] || s) : s;
function translateMenu(menu) {
  for (const item of menu.items) {
    if (item.label) item.label = mt(item.label);
    if (item.submenu) translateMenu(item.submenu);
  }
}
const LIB = path.join(DATA, 'library');
const ENGINE = path.join(DATA, 'engine');
// python-build-standalone lays a Windows install out as python\python.exe, and a Unix one as python/bin/python3.
const PY = isWin ? path.join(ENGINE, 'python', 'python.exe') : path.join(ENGINE, 'python', 'bin', 'python3');
const ENGINE_MARK = path.join(ENGINE, 'engine.json');
const ENGINE_VERSION = 1;
const PY_URLS = {
  arm64: 'https://github.com/astral-sh/python-build-standalone/releases/download/20241016/cpython-3.11.10+20241016-aarch64-apple-darwin-install_only.tar.gz',
  x64: 'https://github.com/astral-sh/python-build-standalone/releases/download/20241016/cpython-3.11.10+20241016-x86_64-apple-darwin-install_only.tar.gz',
  linux: 'https://github.com/astral-sh/python-build-standalone/releases/download/20241016/cpython-3.11.10+20241016-x86_64-unknown-linux-gnu-install_only.tar.gz',
  win: 'https://github.com/astral-sh/python-build-standalone/releases/download/20241016/cpython-3.11.10+20241016-x86_64-pc-windows-msvc-install_only.tar.gz',
};
const ENGINE_SRC = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, '..', 'engine');
const SEPARATE_PY = path.join(ENGINE_SRC, 'separate.py');
const PREPARE_PY = path.join(ENGINE_SRC, 'prepare.py');
const ANALYZE_PY = path.join(ENGINE_SRC, 'analyze.py');
// the listening models: Basic Pitch (notes), Beat This! (beats), BTC (chords, shipped inside the app)
const MODELS_VERSION = 1;
const BEAT_CKPT = path.join(ENGINE, 'models', 'beat_this-final0.ckpt');
const BEAT_URL = 'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt';
const MODEL_PKGS = ['onnxruntime', 'librosa>=0.10,<0.12', 'mir_eval', 'pretty_midi', 'resampy>=0.2.2,<0.4.3', 'scikit-learn', 'scipy', 'soxr', 'rotary-embedding-torch', 'setuptools<81'];
const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac', 'ogg', 'opus', 'webm', 'mp4'];

let win = null;
const jobs = new Map(); // songId -> child process
let installing = null;

/* ---------------- window ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1380, height: 880, minWidth: 980, minHeight: 660,
    title: APP_NAME,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: isMac ? 'sidebar' : undefined,
    visualEffectState: 'followWindow',
    backgroundColor: isMac ? '#00000000' : ({ normal: '#0a0c13', light: '#eef0f5', neon: '#05030b' }[prefs.theme] || '#0a0c13'),
    transparent: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
}

function send(channel, payload) { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); }

function buildMenu() {
  const t = [
    ...(isMac ? [{ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [
      { label: 'Open Song…', accelerator: 'CmdOrCtrl+O', click: () => send('menu', 'open') },
      { label: 'Export Audio…', accelerator: 'CmdOrCtrl+Shift+E', click: () => send('menu', 'export-audio') },
      { label: 'Export Chart as Text…', accelerator: 'CmdOrCtrl+E', click: () => send('menu', 'export') },
      { type: 'separator' },
      { label: isMac ? 'Show Library in Finder' : 'Show Library in Explorer', click: () => shell.openPath(LIB) },
      ...(isMac ? [{ type: 'separator' }, { role: 'close' }] : [{ role: 'quit' }]) ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Playback', submenu: [
      { label: 'Play / Pause', accelerator: 'Space', registerAccelerator: false, click: () => send('menu', 'play') },
      { label: 'Back 5 Seconds', accelerator: 'Left', registerAccelerator: false, click: () => send('menu', 'back') },
      { label: 'Forward 5 Seconds', accelerator: 'Right', registerAccelerator: false, click: () => send('menu', 'fwd') },
      { label: 'Toggle Loop', accelerator: 'L', registerAccelerator: false, click: () => send('menu', 'loop') },
      { label: 'Loop Current Bar', accelerator: 'Shift+L', registerAccelerator: false, click: () => send('menu', 'loopbar') },
      { type: 'separator' },
      { label: 'Record', accelerator: 'CmdOrCtrl+R', click: () => send('menu', 'record') },
      { label: 'Input Settings…', accelerator: 'CmdOrCtrl+I', click: () => send('menu', 'input') },
      { type: 'separator' },
      { label: 'Split into Instruments', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('menu', 'separate') } ] },
    { label: 'Tools', submenu: [
      { label: 'Tuner', accelerator: 'CmdOrCtrl+T', click: () => send('menu', 'tuner') },
      { label: 'Karaoke', accelerator: 'CmdOrCtrl+K', click: () => send('menu', 'karaoke') } ] },
    { label: 'View', submenu: [
      { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+Alt+S', click: () => send('menu', 'sidebar') },
      { label: 'Zoom Timeline In', accelerator: 'CmdOrCtrl+=', click: () => send('menu', 'zoomin') },
      { label: 'Zoom Timeline Out', accelerator: 'CmdOrCtrl+-', click: () => send('menu', 'zoomout') },
      { type: 'separator' },
      { label: 'Theme', submenu: [
        { id: 'theme-normal', label: 'Normal', type: 'radio', checked: (prefs.theme || 'normal') === 'normal', click: () => send('menu', 'theme:normal') },
        { id: 'theme-light', label: 'Light', type: 'radio', checked: prefs.theme === 'light', click: () => send('menu', 'theme:light') },
        { id: 'theme-neon', label: 'Neon', type: 'radio', checked: prefs.theme === 'neon', click: () => send('menu', 'theme:neon') } ] },
      { type: 'separator' }, { role: 'togglefullscreen' },
      ...(app.isPackaged ? [] : [{ role: 'reload' }, { role: 'toggleDevTools' }]) ] },
    { role: 'windowMenu' },
    ...(isMac ? [] : [{ role: 'help', submenu: [{ label: 'About Song CSI', click: () => dialog.showMessageBox(win, { type: 'info', title: 'About Song CSI', message: `Song CSI ${app.getVersion()}`, detail: `Made by ${AUTHOR}.\n\nRuns Demucs (MIT), Beat This! (MIT), BTC (MIT) and Basic Pitch (Apache 2.0) locally.\n\nSong CSI is an independent project and isn't affiliated with CBS or the CSI television series.`, buttons: ['OK'] }) }] }]),
  ];
  const menu = Menu.buildFromTemplate(t);
  translateMenu(menu);
  Menu.setApplicationMenu(menu);
}

/* ---------------- library ---------------- */
const songDir = id => { if (!/^[a-f0-9]{16,64}$/.test(id)) throw new Error('bad song id'); return path.join(LIB, id); };
async function readJSON(p, d) { try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch (e) { return d; } }
async function writeJSON(p, v) { const tmp = p + '.tmp'; await fsp.writeFile(tmp, JSON.stringify(v)); await fsp.rename(tmp, p); }
const toAB = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

async function importFile(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  if (!AUDIO_EXT.includes(ext)) throw new Error('That file type isn\'t supported. Use mp3, m4a, wav, aiff, flac or ogg.');
  const buf = await fsp.readFile(filePath);
  const id = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 24);
  const dir = songDir(id);
  await fsp.mkdir(path.join(dir, 'stems'), { recursive: true });
  const src = path.join(dir, 'source.' + ext);
  if (!fs.existsSync(src)) await fsp.writeFile(src, buf);
  const meta = await readJSON(path.join(dir, 'meta.json'), null);
  const name = meta?.name || path.basename(filePath).replace(/\.[^.]+$/, '');
  if (!meta) await writeJSON(path.join(dir, 'meta.json'), { id, name, sourceFile: 'source.' + ext, addedAt: new Date().toISOString() });
  return { id, name, bytes: toAB(buf), meta: meta || null };
}

ipcMain.handle('open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open a song', properties: ['openFile'], filters: [{ name: 'Audio', extensions: AUDIO_EXT }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return importFile(r.filePaths[0]);
});
ipcMain.handle('import-path', (e, p) => importFile(p));
ipcMain.handle('library', async () => {
  await fsp.mkdir(LIB, { recursive: true });
  const out = [];
  for (const id of await fsp.readdir(LIB)) {
    if (!/^[a-f0-9]{16,64}$/.test(id)) continue;
    const m = await readJSON(path.join(LIB, id, 'meta.json'), null);
    if (!m) continue;
    out.push({ id, name: m.name, addedAt: m.addedAt, openedAt: m.openedAt || m.addedAt, duration: m.summary?.duration, key: m.summary?.key, tempo: m.summary?.tempo, stems: Array.isArray(m.stems) && m.stems.length > 0 });
  }
  out.sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)));
  return out;
});
ipcMain.handle('load-song', async (e, id) => {
  const dir = songDir(id), m = await readJSON(path.join(dir, 'meta.json'), null);
  if (!m) throw new Error('This song is no longer in the library.');
  const bytes = await fsp.readFile(path.join(dir, m.sourceFile));
  m.openedAt = new Date().toISOString(); await writeJSON(path.join(dir, 'meta.json'), m);
  return { meta: m, bytes: toAB(bytes) };
});
ipcMain.handle('save-meta', async (e, id, patch) => {
  const p = path.join(songDir(id), 'meta.json'), m = await readJSON(p, {});
  Object.assign(m, patch); await writeJSON(p, m); return true;
});
const stemName = s => { if (!/^[a-z0-9]{1,16}$/.test(s)) throw new Error('bad stem'); return s; };
ipcMain.handle('read-stem', async (e, id, stem) => {
  const base = path.join(songDir(id), 'stems', stemName(stem));
  for (const ext of ['.flac', '.wav']) if (fs.existsSync(base + ext)) return toAB(await fsp.readFile(base + ext));
  throw new Error('That instrument file is missing.');
});
// derived stems (the second guitar) are written by the app itself as WAV
ipcMain.handle('write-stem', async (e, id, stem, bytes) => { await fsp.writeFile(path.join(songDir(id), 'stems', stemName(stem) + '.wav'), Buffer.from(bytes)); return true; });
ipcMain.handle('remove-stem', async (e, id, stem) => { await fsp.rm(path.join(songDir(id), 'stems', stemName(stem) + '.wav'), { force: true }); return true; });
ipcMain.handle('delete-song', async (e, id) => { await fsp.rm(songDir(id), { recursive: true, force: true }); return true; });
ipcMain.handle('reveal-song', (e, id) => { shell.showItemInFolder(path.join(songDir(id), 'meta.json')); });
ipcMain.handle('save-text', async (e, defaultName, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return false;
  await fsp.writeFile(r.filePath, text, 'utf8'); return true;
});
ipcMain.handle('save-binary', async (e, defaultName, bytes) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('music'), defaultName), filters: [{ name: 'WAV audio', extensions: ['wav'] }] });
  if (r.canceled || !r.filePath) return false;
  await fsp.writeFile(r.filePath, Buffer.from(bytes)); return true;
});
// audio export: the user picks a file (the mix) or a folder (separate tracks); the page only sends file names
const exportsOpen = new Map(); let exportSeq = 0;
const safeName = s => String(s || '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, '-').replace(/^[.\s]+/, '').trim().slice(0, 180) || 'Untitled';
ipcMain.handle('export-target', async (e, kind, base) => {
  if (kind === 'file') {
    const r = await dialog.showSaveDialog(win, { title: 'Export the mix', defaultPath: path.join(app.getPath('music'), safeName(base) + '.wav'), filters: [{ name: 'WAV audio', extensions: ['wav'] }] });
    if (r.canceled || !r.filePath) return null;
    const token = ++exportSeq; exportsOpen.set(token, { file: r.filePath }); return { token, label: path.basename(r.filePath) };
  }
  const r = await dialog.showOpenDialog(win, { title: 'Choose where to put the tracks', buttonLabel: 'Export Here', message: 'Song CSI makes a new folder here with one file per track.', defaultPath: app.getPath('music'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const root = r.filePaths[0], name = safeName(base); let dir = path.join(root, name), n = 2;
  while (fs.existsSync(dir)) dir = path.join(root, `${name} ${n++}`);
  await fsp.mkdir(dir, { recursive: true });
  const token = ++exportSeq; exportsOpen.set(token, { dir }); return { token, label: path.basename(dir) };
});
ipcMain.handle('export-write', async (e, token, name, bytes) => {
  const x = exportsOpen.get(token); if (!x) throw new Error('The export was closed.');
  await fsp.writeFile(x.file || path.join(x.dir, safeName(name)), Buffer.from(bytes)); return true;
});
ipcMain.handle('export-done', (e, token, reveal) => { const x = exportsOpen.get(token); exportsOpen.delete(token); if (x && reveal) shell.showItemInFolder(x.file || x.dir); return true; });
ipcMain.handle('set-theme', async (e, theme) => {
  if (!THEMES.includes(theme)) return false;
  prefs.theme = theme; nativeTheme.themeSource = themeSource(theme);
  const item = Menu.getApplicationMenu()?.getMenuItemById('theme-' + theme); if (item) item.checked = true;
  try { await fsp.writeFile(PREFS, JSON.stringify(prefs)); } catch (x) {}
  return true;
});
ipcMain.handle('app-info', () => ({ name: APP_NAME, version: app.getVersion(), author: AUTHOR, language: lang }));
ipcMain.on('get-lang', e => { e.returnValue = lang; });
ipcMain.handle('set-lang', async (e, next) => {
  if (!['en', 'es'].includes(next) || next === lang) return lang === next;
  lang = next; prefs.lang = next;
  try { await fsp.writeFile(PREFS, JSON.stringify(prefs)); } catch (x) {}
  if (win) win.setTitle(mt(APP_NAME));
  buildMenu();
  return true;
});
ipcMain.handle('mic-access', async () => {
  if (process.platform !== 'darwin') return true;
  const st = systemPreferences.getMediaAccessStatus('microphone');
  if (st === 'granted') return true;
  if (st === 'denied' || st === 'restricted') return false;
  return systemPreferences.askForMediaAccess('microphone');
});
ipcMain.handle('open-external', (e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });

/* ---------------- separation engine ---------------- */
async function engineReady() { const m = await readJSON(ENGINE_MARK, null); return !!(m && m.version === ENGINE_VERSION && fs.existsSync(PY)); }
async function modelsReady() { const m = await readJSON(ENGINE_MARK, null); return !!(m && m.version === ENGINE_VERSION && m.models === MODELS_VERSION && fs.existsSync(PY)); }
ipcMain.handle('engine-status', async () => ({ installed: await engineReady(), models: await modelsReady(), beatModel: fs.existsSync(BEAT_CKPT), installing: !!installing }));

function run(cmd, args, onLine, opts = {}) {
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, {
      PYTHONUNBUFFERED: '1', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONNOUSERSITE: '1',
      PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1',
    });
    // windowsHide keeps the console from flashing up every time Python or pip starts.
    const p = spawn(cmd, args, Object.assign({ env, windowsHide: true }, opts));
    let tail = '', part = '';
    // stdout is split into whole lines (a JSON result can be far longer than one chunk); stderr chunk by chunk
    const feedOut = d => { const s = d.toString(); tail = (tail + s).slice(-4000); part += s; const lines = part.split(/\r?\n|\r/); part = lines.pop(); lines.forEach(l => l.trim() && onLine && onLine(l.trim())); };
    const feedErr = d => { const s = d.toString(); tail = (tail + s).slice(-4000); s.split(/\r?\n|\r/).forEach(l => l.trim() && onLine && onLine(l.trim())); };
    p.stdout.on('data', feedOut); p.stderr.on('data', feedErr);
    p.on('error', reject);
    p.on('close', code => { if (part.trim() && onLine) onLine(part.trim()); code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} exited with ${code}: ${tail.split('\n').slice(-6).join(' ').slice(-400)}`)); });
    if (opts.track) opts.track(p);
  });
}

// End a Python job. On Windows kill('SIGTERM') only terminates the direct child, so use taskkill /T.
function killProc(p) {
  if (!p || p.exitCode !== null || p.signalCode) return;
  try {
    if (isWin && p.pid) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else p.kill('SIGTERM');
  } catch (e) { try { p.kill(); } catch (x) {} }
}

// Unpack a .tar.gz without relying on tar.exe: python-build-standalone ships a plain ustar/pax archive.
function extractTarGz(archive, dest) {
  return new Promise((resolve, reject) => {
    const outRoot = path.resolve(dest);
    const input = fs.createReadStream(archive);
    const gunzip = zlib.createGunzip();
    let buf = Buffer.alloc(0), longName = '', paxPath = '', done = false;
    const fail = e => { if (!done) { done = true; input.destroy(); gunzip.destroy(); reject(e); } };
    input.on('error', fail); gunzip.on('error', fail);

    async function drain() {
      let off = 0;
      while (buf.length - off >= 512) {
        const h = buf.subarray(off, off + 512);
        if (h.every(b => b === 0)) { off += 512; continue; }
        const str = (a, b) => h.toString('utf8', a, b).replace(/\0[\s\S]*$/, '');
        const name = str(0, 100), prefix = str(345, 500);
        const size = parseInt(str(124, 136).trim() || '0', 8) || 0;
        const type = String.fromCharCode(h[156] || 48);
        const next = off + 512 + Math.ceil(size / 512) * 512;
        if (buf.length < next) break;
        const data = buf.subarray(off + 512, off + 512 + size);
        off = next;
        if (type === 'L') { longName = data.toString('utf8').replace(/\0[\s\S]*$/, ''); continue; }
        if (type === 'x' || type === 'g') {
          for (const rec of data.toString('utf8').split('\n')) {
            const m = /^\d+ path=(.*)$/.exec(rec); if (m) paxPath = m[1];
          }
          continue;
        }
        if (type === 'K') continue;
        const full = paxPath || longName || (prefix ? prefix + '/' + name : name);
        paxPath = ''; longName = '';
        if (type !== '0' && type !== '\0' && type !== '7') continue; // directories are made on demand
        const rel = full.split('/').filter(p => p && p !== '.');
        if (!rel.length || rel.includes('..')) continue;
        const out = path.resolve(outRoot, ...rel);
        if (out !== outRoot && !out.startsWith(outRoot + path.sep)) continue;
        await fsp.mkdir(path.dirname(out), { recursive: true });
        await fsp.writeFile(out, data);
      }
      buf = buf.subarray(off);
    }

    gunzip.on('data', chunk => {
      if (done) return;
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      gunzip.pause();
      drain().then(() => { if (!done) gunzip.resume(); }, fail);
    });
    gunzip.on('end', () => { if (!done) { done = true; resolve(); } });
    input.pipe(gunzip);
  });
}

async function download(url, dest, onProgress) {
  const res = await net.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const total = +res.headers.get('content-length') || 0;
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length; out.write(Buffer.from(value));
    if (total) onProgress(got / total);
  }
  await new Promise((r, j) => out.end(err => err ? j(err) : r()));
}

function pipRunner(ev) {
  return (pkgs, from, to, label, extra = []) => {
    let n = 0;
    return run(PY, ['-m', 'pip', 'install', '--no-input', ...extra, ...pkgs], line => {
      const m = line.match(/^(Collecting|Downloading|Installing collected packages|Successfully installed)\s*(.*)$/);
      if (!m) return;
      n++;
      const name = m[1] === 'Collecting' || m[1] === 'Downloading' ? m[2].split(/[\s(]/)[0].replace(/-\d.*$/, '') : '';
      ev('pip', Math.min(to - 0.01, from + (to - from) * (1 - Math.exp(-n / 18))), m[1].startsWith('Install') || m[1].startsWith('Success') ? `Installing ${label}` : `Downloading ${name || label}`);
    });
  };
}
async function installModels(ev, from, to) {
  const pip = pipRunner(ev), span = to - from;
  await pip(['basic-pitch==0.4.0', 'beat_this==1.1.0'], from, from + span * 0.1, 'the note and beat models', ['--no-deps']);
  await pip(MODEL_PKGS, from + span * 0.1, from + span * 0.6, 'the listening models');
  await fsp.mkdir(path.dirname(BEAT_CKPT), { recursive: true });
  if (!fs.existsSync(BEAT_CKPT)) {
    try {
      ev('beat', from + span * 0.6, 'Downloading the beat model');
      await download(BEAT_URL, BEAT_CKPT + '.part', f => ev('beat', from + span * (0.6 + 0.35 * f), 'Downloading the beat model'));
      await fsp.rename(BEAT_CKPT + '.part', BEAT_CKPT);
    } catch (e) { await fsp.rm(BEAT_CKPT + '.part', { force: true }); ev('note', from + span * 0.95, 'The beat model couldn\'t be downloaded, so beats use the built-in tracker for now.'); }
  }
  ev('check', from + span * 0.96, 'Checking the listening models');
  await run(PY, [ANALYZE_PY, 'check']);
  const m = await readJSON(ENGINE_MARK, {}); m.models = MODELS_VERSION; m.modelsAt = new Date().toISOString(); await writeJSON(ENGINE_MARK, m);
}
ipcMain.handle('models-install', async () => {
  if (installing) return installing;
  installing = (async () => {
    const ev = (stage, value, message) => send('engine-event', { stage, value, message });
    try {
      if (!(await engineReady())) return { ok: false, error: 'engine-missing' };
      await installModels(ev, 0.02, 1);
      ev('done', 1, 'Ready'); return { ok: true, beatModel: fs.existsSync(BEAT_CKPT) };
    } catch (e) { ev('error', 0, String(e.message || e)); return { ok: false, error: String(e.message || e) }; }
    finally { installing = null; }
  })();
  return installing;
});
ipcMain.handle('engine-install', async () => {
  if (installing) return installing;
  installing = (async () => {
    const ev = (stage, value, message) => send('engine-event', { stage, value, message });
    try {
      await fsp.mkdir(ENGINE, { recursive: true });
      if (!fs.existsSync(PY)) {
        ev('python', 0, 'Downloading Python');
        const tgz = path.join(ENGINE, 'python.tar.gz');
        const url = isWin ? PY_URLS.win : (process.platform === 'darwin' ? PY_URLS[process.arch === 'arm64' ? 'arm64' : 'x64'] : PY_URLS.linux);
        await download(url, tgz, f => ev('python', f * 0.12, 'Downloading Python'));
        ev('python', 0.12, 'Unpacking Python');
        await extractTarGz(tgz, ENGINE);
        await fsp.rm(tgz, { force: true });
      }
      const pip = pipRunner(ev);
      ev('pip', 0.14, 'Preparing installer');
      await run(PY, ['-m', 'pip', 'install', '--no-input', '--upgrade', 'pip']);
      // Pinned: demucs 4.0.1 loads its weights with torch.load(weights_only default), which torch 2.6 changed.
      await pip(['torch==2.5.1', 'torchaudio==2.5.1', 'numpy<2.3', 'soundfile', 'einops', 'julius', 'pyyaml', 'tqdm', 'dora-search'], 0.16, 0.72, 'PyTorch');
      await pip(['openunmix', 'demucs==4.0.1'], 0.72, 0.76, 'Demucs', ['--no-deps']);
      ev('check', 0.76, 'Checking the engine');
      await run(PY, ['-c', 'import torch, demucs.apply, demucs.pretrained, soundfile; print("ok")']);
      const prev = await readJSON(ENGINE_MARK, {});
      await writeJSON(ENGINE_MARK, Object.assign(prev, { version: ENGINE_VERSION, installedAt: new Date().toISOString() }));
      try { await installModels(ev, 0.77, 0.99); } catch (e) { ev('note', 0.99, 'The listening models didn\'t install: ' + (e.message || e)); }
      ev('done', 1, 'Ready');
      return { ok: true };
    } catch (e) {
      ev('error', 0, String(e.message || e));
      return { ok: false, error: String(e.message || e) };
    } finally { installing = null; }
  })();
  return installing;
});

// Fallback for the renderer's Web Audio mix: decode/resample the original file with the engine's Python.
ipcMain.handle('prepare-wav', async (e, id) => {
  const dir = songDir(id), m = await readJSON(path.join(dir, 'meta.json'), null);
  if (!m) throw new Error('This song is no longer in the library.');
  if (!(await engineReady())) throw new Error('engine-missing');
  const src = path.join(dir, m.sourceFile), wav = path.join(dir, 'mix44k.wav');
  await run(PY, [PREPARE_PY, '--input', src, '--out', wav]);
  try { return toAB(await fsp.readFile(wav)); }
  finally { await fsp.rm(wav, { force: true }); }
});

ipcMain.handle('separate', async (e, id, wavBytes, opts = {}) => {
  if (jobs.has(id)) return { ok: false, error: 'Already separating this song.' };
  if (!(await engineReady())) return { ok: false, error: 'engine-missing' };
  const dir = songDir(id), wav = path.join(dir, 'mix44k.wav'), out = path.join(dir, 'stems');
  await fsp.writeFile(wav, Buffer.from(wavBytes));
  const ev = x => send('sep-event', Object.assign({ id }, x));
  const args = [SEPARATE_PY, '--input', wav, '--out', out];
  if (opts.testRandomModel) args.push('--test-random-model');
  let done = null, err = null;
  try {
    await run(PY, args, line => {
      if (!line.startsWith('{')) { if (/Downloading|%\|/.test(line)) ev({ event: 'stage', stage: 'model-download' }); return; }
      try { const m = JSON.parse(line); if (m.event === 'done') done = m; if (m.event === 'error') err = m.message; ev(m); } catch (x) {}
    }, { track: p => jobs.set(id, p) });
  } catch (x) { err = err || String(x.message || x); }
  finally { jobs.delete(id); fsp.rm(wav, { force: true }).catch(() => {}); }
  if (done) {
    const p = path.join(dir, 'meta.json'), m = await readJSON(p, {});
    m.stems = done.stems; m.stemDevice = done.device; m.separatedAt = new Date().toISOString();
    delete m.guitars; delete m.leadNotes; delete m.melody; await fsp.rm(path.join(out, 'guitar2.wav'), { force: true });
    await writeJSON(p, m);
    return { ok: true, stems: done.stems };
  }
  return { ok: false, error: err || 'Separation stopped.' };
});
ipcMain.handle('separate-cancel', (e, id) => { const p = jobs.get(id); if (p) killProc(p); return !!p; });

// the listening models run one job at a time, in the order asked
let listenChain = Promise.resolve();
const listenProcs = new Set();
ipcMain.handle('listen', (e, id, cmd, wavBytes) => {
  const job = listenChain.then(async () => {
    if (!['song', 'notes', 'parts'].includes(cmd)) return { ok: false, error: 'bad command' };
    if (!(await modelsReady())) return { ok: false, error: 'models-missing' };
    const dir = songDir(id), stems = path.join(dir, 'stems'), ev = x => send('listen-event', Object.assign({ id, cmd }, x));
    const args = [ANALYZE_PY, cmd];
    let tmp = null;
    if (cmd === 'song') { tmp = path.join(dir, 'listen44k.wav'); await fsp.writeFile(tmp, Buffer.from(wavBytes)); args.push('--mix', tmp); if (fs.existsSync(BEAT_CKPT)) args.push('--beat-ckpt', BEAT_CKPT); }
    else { args.push('--stems', stems); if (cmd === 'parts') args.push('--out', path.join(stems, 'guitar2.wav')); }
    let result = null, err = null;
    try {
      await run(PY, args, line => {
        if (!line.startsWith('{')) return;
        try { const m = JSON.parse(line); if (m.event === 'done') result = m.result; else if (m.event === 'error') err = m.message; else ev(m); } catch (x) {}
      }, { track: p => { listenProcs.add(p); p.on('close', () => listenProcs.delete(p)); } });
    } catch (x) { err = err || String(x.message || x); }
    finally { if (tmp) fsp.rm(tmp, { force: true }).catch(() => {}); }
    return result ? { ok: true, result } : { ok: false, error: err || 'The listening models stopped.' };
  });
  listenChain = job.catch(() => {});
  return job;
});

/* ---------------- app lifecycle ---------------- */
app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion(), copyright: `© 2026 ${AUTHOR}`, credits: `Made by ${AUTHOR}.\n\nOpen-source models it runs on this computer: Demucs for stem separation (MIT), Beat This! for beats (MIT), BTC for chords (MIT) and Basic Pitch for notes (Apache 2.0).`, authors: [AUTHOR] });
const audioArg = p => typeof p === 'string' && AUDIO_EXT.includes(path.extname(p).slice(1).toLowerCase());
const isFile = p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
let pendingOpen = isWin ? process.argv.slice(1).filter(a => !a.startsWith('-') && audioArg(a) && isFile(a)) : [];
// One window at a time: two copies writing the same library would fight over meta.json.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
else app.on('second-instance', (e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  const p = argv.slice(1).find(a => !a.startsWith('-') && audioArg(a) && isFile(a));
  if (p) { if (win) send('open-path', p); else pendingOpen.push(p); }
});
app.on('open-file', (e, p) => { e.preventDefault(); if (win) send('open-path', p); else pendingOpen.push(p); });
if (primary) app.whenReady().then(() => {
  // audio input only; every other permission is refused
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => cb(permission === 'media' && !(details.mediaTypes || []).includes('video')));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media');
  buildMenu(); createWindow();
  win.webContents.once('did-finish-load', () => { pendingOpen.forEach(p => send('open-path', p)); pendingOpen = []; });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { for (const p of [...jobs.values(), ...listenProcs]) killProc(p); if (!isMac) app.quit(); });
app.on('before-quit', () => { for (const p of [...jobs.values(), ...listenProcs]) killProc(p); });
