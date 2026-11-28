// End-to-end check of the packaged Windows app: launch it, talk to the renderer over CDP,
// install the engine if needed, import a synthesised song, separate it and read the models.
//
//   node scripts/e2e.mjs            full run (installs the ~600 MB engine on first use)
//   node scripts/e2e.mjs --quick    launch + engine status only
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exe = path.join(root, 'dist', 'Song-CSI-win-x64', 'Song CSI.exe');
const port = 9333;
const quick = process.argv.includes('--quick');
const es = process.argv.includes('--es');
const appData = path.join(process.env.LOCALAPPDATA || os.homedir(), 'Song CSI');
const work = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'opencode', 'songcsi-e2e');
fs.mkdirSync(work, { recursive: true });

if (!fs.existsSync(exe)) throw new Error(`build the app first (missing ${exe})`);

const wait = ms => new Promise(r => setTimeout(r, ms));
async function target(timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(t => t.type === 'page' && /index\.html/.test(t.url));
      if (page) return page;
    } catch (e) {}
    await wait(400);
  }
  throw new Error('the app did not expose a debugging target');
}

console.log('launching', exe);
const app = spawn(exe, [`--remote-debugging-port=${port}`], { stdio: 'ignore', windowsHide: false });
let ws, seq = 0;
const pending = new Map();
try {
  const page = await target();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression, timeout = 120000) => {
    let timer;
    const r = await Promise.race([
      send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('CDP evaluate timed out')), timeout); }),
    ]).finally(() => clearTimeout(timer));
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');

  const status = await evalJs('tl.engineStatus()');
  console.log('engine status:', status);
  const info = await evalJs('tl.appInfo()');
  console.log('app:', info);

  const shot = async name => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(work, name);
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    console.log('screenshot ->', file);
  };
  await shot('shot-welcome.png');

  if (es) {
    console.log('switching UI to Spanish...');
    console.log('preload:', await evalJs(`({ hasSet: typeof tl.setLanguage, hasGet: typeof tl.language, raw: tl.language(), info: tl.appInfo() })`));
    await evalJs("tl.setLanguage('es')");
    await wait(600);
    const check = await evalJs(`({ lang: tl.language(), title: document.title, es: document.body.innerText.includes('Suelta una canción'), menu: document.documentElement.lang })`);
    console.log('spanish check:', check);
    if (!check.es || check.lang !== 'es') throw new Error('Spanish locale did not apply');
    await shot('shot-welcome-es.png');
  }

  if (quick) { console.log('quick run: done'); }
  else {
    if (!status.installed) {
      console.log('installing the engine (Python, PyTorch, Demucs, listening models)...');
      const t0 = Date.now();
      const r = await evalJs('tl.installEngine()', 45 * 60 * 1000);
      console.log('install result:', r, `(${Math.round((Date.now() - t0) / 1000)}s)`);
      if (!r?.ok) throw new Error('engine install failed');
    }
    console.log('engine status after install:', await evalJs('tl.engineStatus()'));

    // A small synthesised song: three chords over a simple beat.
    const wav = synthWav(path.join(work, 'test-song.wav'));
    const b64 = fs.readFileSync(wav).toString('base64');
    const imported = await evalJs(`(async () => {
      const song = await tl.importPath(${JSON.stringify(wav)});
      return { id: song.id, name: song.name, bytes: song.bytes.byteLength };
    })()`);
    console.log('imported:', imported);

    console.log('separating stems...');
    const t1 = Date.now();
    const sep = await evalJs(`(async () => {
      const bytes = Uint8Array.from(atob('${b64}'), c => c.charCodeAt(0));
      return tl.separate(${JSON.stringify(imported.id)}, bytes);
    })()`, 30 * 60 * 1000);
    console.log('separation:', sep, `(${Math.round((Date.now() - t1) / 1000)}s)`);
    const stemsDir = path.join(appData, 'library', imported.id, 'stems');
    const stems = fs.existsSync(stemsDir) ? fs.readdirSync(stemsDir) : [];
    console.log('stem files:', stems);

    console.log('running the listening models (beats, chords, notes)...');
    const listen = await evalJs(`(async () => {
      const bytes = Uint8Array.from(atob('${b64}'), c => c.charCodeAt(0));
      return tl.listen(${JSON.stringify(imported.id)}, 'song', bytes);
    })()`, 30 * 60 * 1000);
    console.log('listen song:', { ok: listen.ok, error: listen.error, chords: !!listen.result?.chords, beats: listen.result?.beats?.length, keys: Object.keys(listen.result || {}) });

    const notes = await evalJs(`tl.listen(${JSON.stringify(imported.id)}, 'notes')`, 30 * 60 * 1000);
    console.log('listen notes:', { ok: notes.ok, error: notes.error, guitar: notes.result?.guitar?.length, bass: notes.result?.bass?.length });

    await evalJs(`tl.loadSong(${JSON.stringify(imported.id)})`);
    await wait(2500);
    await shot('shot-song.png');
    await evalJs(`tl.deleteSong(${JSON.stringify(imported.id)})`); // don't leave the test song in the user's library

    const problems = [];
    if (!sep?.ok) problems.push('separation failed');
    if (stems.length < 6) problems.push(`only ${stems.length} stems`);
    if (!listen?.ok) problems.push('chord/beat models failed');
    if (!notes?.ok) problems.push('note models failed');
    if (problems.length) throw new Error(problems.join('; '));
    console.log('E2E OK');
  }
} finally {
  try { ws?.close(); } catch (e) {}
  try { spawn('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch (e) {}
}

function synthWav(file) {
  const sr = 44100, secs = 8, ch = 2, frames = sr * secs;
  const data = Buffer.alloc(frames * ch * 2);
  const chords = [[220, 277.18, 329.63], [246.94, 311.13, 369.99], [196, 246.94, 293.66]];
  for (let i = 0; i < frames; i++) {
    const t = i / sr, bar = Math.min(2, Math.floor(t / 2));
    let v = 0;
    for (const f of chords[bar]) v += 0.22 * Math.sin(2 * Math.PI * f * t);
    const beat = Math.exp(-((t % 0.5) * 14)) * 0.25 * Math.sin(2 * Math.PI * 60 * t);
    const s = Math.max(-1, Math.min(1, v + beat));
    const pcm = Math.round(s * 32767);
    data.writeInt16LE(pcm, i * 4);
    data.writeInt16LE(pcm, i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(ch, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * ch * 2, 28); h.writeUInt16LE(ch * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([h, data]));
  return file;
}
