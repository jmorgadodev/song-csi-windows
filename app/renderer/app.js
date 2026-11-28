// Song CSI renderer: library, multitrack player, timeline, chart and stem separation UI. Made by witheringtodeath_.
'use strict';
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ANALYSIS_VERSION = 2;
const STEMS = [
  { id: 'vocals', name: 'Vocals' }, { id: 'drums', name: 'Drums' }, { id: 'bass', name: 'Bass' },
  { id: 'guitar', name: 'Guitar' }, { id: 'guitar1', name: 'Guitar 1' }, { id: 'guitar2', name: 'Guitar 2' },
  { id: 'piano', name: 'Piano' }, { id: 'other', name: 'Other' },
];
const BASE_STEMS = STEMS.filter(s => !/^guitar\d$/.test(s.id));
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];
const pref = { get(k, d) { try { const v = localStorage.getItem('tl.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('tl.' + k, JSON.stringify(v)); } catch (e) {} } };

const S = {
  library: [], song: null, R: null, mixBuffer: null, loading: false,
  inst: pref.get('inst', 'guitar'), voicing: 'open', transpose: 0, capo: 0, smooth: 5, sevenths: pref.get('sevenths', true), dsens: 5, view: 'sheet',
  segs: [], bars: [], lines: [], dlines: [], hits: null, labels: null,
  zoom: 1, follow: true, loop: { on: false, a: 0, b: 0 }, separating: false, engine: { installed: false },
  speed: 1, semis: 0, karaoke: false, guide: 0,
  stemMap: null, guitarBusy: false, leadNotes: null, leadBusy: false,
  notes: null, notesBusy: false, ntab: null, tabSrc: { guitar: 'chords', lead: 'notes', bass: 'notes' }, tuning: 'std', btuning: 'std',
};
document.body.classList.add(window.tl.platform === 'darwin' ? 'platform-mac' : 'platform-other');

/* ---------------- small UI helpers ---------------- */
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms); }
const fmtClock = t => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const stemColor = id => `var(--st-${id})`;
function showCtx(x, y, items) {
  const c = $('ctx');
  c.innerHTML = items.map((it, i) => it.sep ? '<hr>' : it.note ? `<div class="ctx-note">${esc(it.note)}</div>` : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}${it.check ? ' on' : ''}"${it.disabled ? ' disabled' : ''}>${esc(it.label)}</button>`).join('');
  c.hidden = false; c.style.left = Math.min(x, innerWidth - 250) + 'px'; c.style.top = Math.max(8, Math.min(y, innerHeight - 20 - items.length * 30)) + 'px';
  c.onclick = e => { const b = e.target.closest('button'); if (!b) return; const it = items[+b.dataset.i]; if (it.confirm && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = it.confirm; return; } c.hidden = true; it.run(); };
}
document.addEventListener('mousedown', e => { if (!e.target.closest('#ctx')) $('ctx').hidden = true; });

/* ---------------- base64 packing for cached analysis ---------------- */
const f32ToB64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const b64ToF32 = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Float32Array(u.buffer); };
const packR = R => ({ v: ANALYSIS_VERSION, fromStems: R.fromStems, duration: R.duration, tempo: R.tempo, key: R.key, beats: f32ToB64(R.beats), chroma: f32ToB64(R.chroma), bass: f32ToB64(R.bass), energy: f32ToB64(R.energy), drums: f32ToB64(R.drums),
  models: R.models || null, downbeats: R.downbeats ? f32ToB64(R.downbeats) : null, cprob: R.cprob ? f32ToB64(R.cprob) : null, clabels: R.clabels || 0 });
const unpackR = p => ({ fromStems: p.fromStems, duration: p.duration, tempo: p.tempo, key: p.key, beats: b64ToF32(p.beats), chroma: b64ToF32(p.chroma), bass: b64ToF32(p.bass), energy: b64ToF32(p.energy), drums: b64ToF32(p.drums),
  models: p.models || null, downbeats: p.downbeats ? b64ToF32(p.downbeats) : null, cprob: p.cprob ? b64ToF32(p.cprob) : null, clabels: p.clabels || 0 });
// a cached analysis is still good unless listening models arrived since it was made
const cacheGood = m => !S.engine.models || (m.models && m.models.chords && (m.models.beats || !S.engine.beatModel));

/* ================= audio engine (multitrack, sample-synced) ================= */
const audio = {
  ac: null, master: null, musicBus: null, tracks: [], sources: [], playing: false, startAt: 0, offset: 0,
  // processed playback: buffers stretched by k and played at rate pf (speed = pf / k)
  k: 1, pf: 1, speed: 1, playSpeed: 1,
  ctx() {
    if (!this.ac) {
      this.ac = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ac.createGain(); this.master.gain.value = 0.9; this.master.connect(this.ac.destination);
      this.musicBus = this.ac.createGain(); this.musicBus.connect(this.master);
    }
    return this.ac;
  },
  duration() { return S.mixBuffer ? S.mixBuffer.duration : 0; },
  setTracks(list) {
    this.stopSources(); this.playing = false;
    for (const t of this.tracks) { try { t.gain.disconnect(); } catch (e) {} }
    const ac = this.ctx();
    this.tracks = list.map(t => { const g = ac.createGain(); g.connect(this.musicBus); return Object.assign({ vol: 0.8, mute: false, solo: false }, t, { gain: g, pbuf: null }); });
    this.k = 1; this.pf = 1; this.speed = 1;
    this.applyGains(true);
  },
  gainOf(t) {
    if (S.karaoke && t.id === 'vocals') return S.guide * S.guide;
    const anySolo = this.tracks.some(x => x.solo); const on = anySolo ? t.solo : !t.mute; return on ? Math.pow(t.vol / 0.8, 2) : 0;
  },
  audible(t) { const anySolo = this.tracks.some(x => x.solo); return anySolo ? t.solo : !t.mute; },
  applyGains(instant) { const now = this.ctx().currentTime; for (const t of this.tracks) { const g = this.gainOf(t); if (instant) t.gain.gain.value = g; else t.gain.gain.setTargetAtTime(g, now, 0.012); } },
  now() {
    if (!this.playing) return this.offset;
    let t = this.offset + Math.max(0, this.ac.currentTime - this.startAt) * this.playSpeed;
    const L = S.loop;
    if (L.on && L.b - L.a > 0.05 && this.offset < L.b && t >= L.b) t = L.a + ((t - L.b) % (L.b - L.a));
    return Math.min(t, this.duration());
  },
  play() {
    if (!this.tracks.length) return;
    const ac = this.ctx(); ac.resume();
    const L = S.loop, dur = this.duration();
    if (L.on && L.b - L.a > 0.05 && (this.offset < L.a || this.offset >= L.b)) this.offset = L.a;
    if (this.offset >= dur - 0.05) this.offset = 0;
    this.stopSources();
    const processed = (this.k !== 1 || this.pf !== 1) && this.tracks.every(t => t.pbuf);
    const k = processed ? this.k : 1, pf = processed ? this.pf : 1;
    this.playSpeed = processed ? this.speed : 1;
    this.sources = this.tracks.map(t => {
      const s = ac.createBufferSource(); s.buffer = processed ? t.pbuf : t.buffer; s.playbackRate.value = pf;
      if (L.on && L.b - L.a > 0.05) { s.loop = true; s.loopStart = L.a * k; s.loopEnd = L.b * k; }
      s.connect(t.gain); return s;
    });
    const when = ac.currentTime + 0.03;
    for (const s of this.sources) s.start(when, Math.min(this.offset * k, s.buffer.duration - 0.01));
    this.startAt = when; this.playing = true; setPlayIcon(); tick();
    if (window.extras) extras.onPlay();
  },
  pause() { this.offset = this.now(); this.stopSources(); this.playing = false; setPlayIcon(); if (window.extras) extras.onPause(); },
  stopSources() { for (const s of this.sources) { try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} } this.sources = []; },
  seek(t) { const was = this.playing; if (was) this.pause(); this.offset = clamp(t, 0, this.duration()); if (was) this.play(); else updateNow(true); },
  relaunch() { if (this.playing) { const t = this.now(); this.pause(); this.offset = t; this.play(); } },
};
function togglePlay() { if (!S.song || S.loading) return; audio.playing ? audio.pause() : audio.play(); }
function setPlayIcon() { $('playIcon').setAttribute('d', audio.playing ? 'M5.5 3.8h3.2v12.4H5.5zM11.3 3.8h3.2v12.4h-3.2z' : 'M6 3.8v12.4L16 10z'); $('playBtn').setAttribute('aria-label', audio.playing ? 'Pause' : 'Play'); }
function tick() {
  if (!audio.playing) return;
  if (!(S.loop.on && S.loop.b - S.loop.a > 0.05) && audio.now() >= audio.duration() - 0.02) { audio.pause(); audio.offset = 0; updateNow(true); return; }
  updateNow(); requestAnimationFrame(tick);
}

/* ================= speed and key (time-stretch in a worker pool) ================= */
const SPEEDS = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25];
const pool = { workers: [], queue: [], busy: 0, size: Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) };
let jobId = 0, procToken = 0;
function runStretch(data, ratio, onProgress) {
  return new Promise((resolve, reject) => { pool.queue.push({ data, ratio, resolve, reject, onProgress }); pumpPool(); });
}
function pumpPool() {
  while (pool.queue.length && pool.busy < pool.size) {
    let w = pool.workers.find(x => !x.busy);
    if (!w) { w = { worker: new Worker('stretch.js'), busy: false }; pool.workers.push(w); }
    const job = pool.queue.shift(), id = ++jobId; w.busy = true; pool.busy++;
    w.worker.onmessage = e => {
      const m = e.data; if (m.job !== id) return;
      if (m.type === 'progress') { job.onProgress && job.onProgress(m.p); return; }
      w.busy = false; pool.busy--; m.type === 'done' ? job.resolve(m.data) : job.reject(new Error(m.message)); pumpPool();
    };
    w.worker.postMessage({ job: id, data: job.data, ratio: job.ratio }, [job.data.buffer]);
  }
}
async function applyTempoKey() {
  const speed = S.speed, semis = S.semis, pf = Math.pow(2, semis / 12), k = pf / speed, token = ++procToken;
  pool.queue.length = 0;
  renderTempoUI();
  if (!audio.tracks.length) return;
  if (speed === 1 && semis === 0) { for (const t of audio.tracks) t.pbuf = null; audio.k = 1; audio.pf = 1; audio.speed = 1; audio.relaunch(); setTempoStatus(''); return; }
  const ac = audio.ctx(), jobs = []; let done = 0, total = 0;
  const prog = {};
  const update = () => { const p = Object.values(prog).reduce((a, b) => a + b, 0) / Math.max(1, total); if (token === procToken) setTempoStatus(`Preparing ${Math.round(speed * 100)}%${semis ? ` · ${semis > 0 ? '+' : ''}${semis}` : ''}… ${Math.round(p * 100)}%`); };
  for (const t of audio.tracks) for (let c = 0; c < t.buffer.numberOfChannels; c++) {
    const key = t.id + c; total++; prog[key] = 0;
    jobs.push(runStretch(t.buffer.getChannelData(c).slice(), k, p => { prog[key] = p; update(); }).then(d => { prog[key] = 1; done++; update(); return { t, c, d }; }));
  }
  update();
  let results;
  try { results = await Promise.all(jobs); } catch (e) { if (token === procToken) { setTempoStatus(''); toast('Couldn\'t change the speed: ' + e.message); } return; }
  if (token !== procToken) return;
  const byTrack = new Map();
  for (const r of results) { if (!byTrack.has(r.t)) byTrack.set(r.t, []); byTrack.get(r.t)[r.c] = r.d; }
  for (const [t, chs] of byTrack) { const b = ac.createBuffer(chs.length, chs[0].length, t.buffer.sampleRate); chs.forEach((d, c) => b.copyToChannel(d, c)); t.pbuf = b; }
  audio.k = k; audio.pf = pf; audio.speed = speed; audio.relaunch(); setTempoStatus('');
}
function setTempoStatus(s) { const el = $('tempoStatus'); el.textContent = s; el.hidden = !s; }
function renderTempoUI() {
  $('speedOut').textContent = Math.round(S.speed * 100) + '%'; $('keyOut').textContent = $('kKeyOut').textContent = S.semis === 0 ? '±0' : (S.semis > 0 ? '+' : '') + S.semis;
  $('speedOut').parentElement.parentElement.classList.toggle('active', S.speed !== 1); $('keyOut').parentElement.parentElement.classList.toggle('active', S.semis !== 0);
}
let tempoT = null;
function changeTempo(fn) { fn(); renderTempoUI(); persist(); if (S.R) renderAll(); clearTimeout(tempoT); tempoT = setTimeout(applyTempoKey, 350); }
$('speedDown').onclick = () => changeTempo(() => { const i = SPEEDS.indexOf(S.speed); S.speed = SPEEDS[Math.max(0, (i < 0 ? 10 : i) - 1)]; });
$('speedUp').onclick = () => changeTempo(() => { const i = SPEEDS.indexOf(S.speed); S.speed = SPEEDS[Math.min(SPEEDS.length - 1, (i < 0 ? 10 : i) + 1)]; });
$('speedOut').ondblclick = () => changeTempo(() => { S.speed = 1; });
$('keyDown').onclick = () => changeTempo(() => { S.semis = clamp(S.semis - 1, -6, 6); });
$('keyUp').onclick = () => changeTempo(() => { S.semis = clamp(S.semis + 1, -6, 6); });
$('keyOut').ondblclick = () => changeTempo(() => { S.semis = 0; });

/* ================= library ================= */
async function refreshLibrary() { try { S.library = await tl.library(); } catch (e) { S.library = []; } renderLibrary(); }
function stemDots() { return `<span class="stems-badge" title="Split into instruments">${BASE_STEMS.map(s => `<i style="--c:${stemColor(s.id)}"></i>`).join('')}</span>`; }
function renderLibrary() {
  const cur = S.song?.id;
  $('lib').innerHTML = S.library.length ? S.library.map(s => `<button class="lib-item" data-id="${s.id}" aria-current="${s.id === cur}">
      <span class="n" title="${esc(s.name)}">${esc(s.name)}</span><span class="mono" style="color:var(--muted);font-size:11px">${s.duration ? fmt(s.duration) : ''}</span>
      <span class="m">${s.key ? esc(s.key) : 'Not analyzed'}${s.tempo ? ' · ' + Math.round(s.tempo) + ' BPM' : ''}${s.stems ? stemDots() : ''}</span></button>`).join('')
    : `<div class="lib-empty">Songs you open appear here.</div>`;
  const rec = S.library.slice(0, 6);
  $('recent').innerHTML = rec.length ? `<h3>Recent</h3><div class="recent-grid">${rec.map(s => `<button class="recent-card" data-id="${s.id}"><b>${esc(s.name)}</b><span>${s.key ? esc(s.key) + ' · ' : ''}${s.tempo ? Math.round(s.tempo) + ' BPM · ' : ''}${s.duration ? fmt(s.duration) : ''}</span></button>`).join('')}</div>` : '';
}
$('lib').addEventListener('click', e => { const b = e.target.closest('.lib-item'); if (b) loadSong(b.dataset.id); });
$('recent').addEventListener('click', e => { const b = e.target.closest('.recent-card'); if (b) loadSong(b.dataset.id); });
$('lib').addEventListener('contextmenu', e => {
  const b = e.target.closest('.lib-item'); if (!b) return; e.preventDefault(); const id = b.dataset.id;
  showCtx(e.clientX, e.clientY, [
    { label: 'Open', run: () => loadSong(id) },
    { label: 'Show in Explorer', run: () => tl.revealSong(id) },
    { label: 'Remove from Library', confirm: 'Click again to remove', danger: true, run: async () => { if (S.song?.id === id) closeSong(); await tl.deleteSong(id); refreshLibrary(); toast('Removed from library'); } },
  ]);
});
async function openDialog() { try { const r = await tl.openDialog(); if (r) await loadSong(r.id); } catch (e) { toast(e.message || 'Couldn\'t open that file.'); } }
async function openPath(p) { try { const r = await tl.importPath(p); await loadSong(r.id); } catch (e) { toast(e.message || 'Couldn\'t open that file.'); } }
$('openBtn').onclick = openDialog; $('openBtn2').onclick = openDialog;
// drag and drop anywhere in the window
let dragDepth = 0;
document.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragleave', e => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); const f = e.dataTransfer?.files?.[0]; if (!f) return; const p = tl.pathForFile(f); if (p) openPath(p); else toast('Couldn\'t read that file.'); });

function closeSong() { audio.setTracks([]); S.song = null; S.R = null; S.mixBuffer = null; S.stemMap = null; S.leadNotes = null; S.notes = null; S.ntab = null; $('song').hidden = true; $('welcome').hidden = false; renderLibrary(); }

/* ================= loading a song ================= */
let worker = null, jobSeq = 0;
function analyzeIn(payload, onProgress) {
  if (!worker) worker = new Worker('analysis.js');
  const job = ++jobSeq;
  return new Promise((resolve, reject) => {
    const h = e => {
      const m = e.data; if (m.job !== job) return;
      if (m.type === 'progress') onProgress(m.stage, m.p);
      else { worker.removeEventListener('message', h); m.type === 'result' ? resolve(m.R) : reject(new Error(m.message)); }
    };
    worker.addEventListener('message', h);
    worker.postMessage(Object.assign({ type: 'analyze' }, payload, { job }));  // payload may set type: 'melody'
  });
}
async function renderMono(buffers, sr, dur) {
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(dur * sr)), sr);
  for (const b of buffers) { const s = off.createBufferSource(); s.buffer = b; s.connect(off.destination); s.start(); }
  return (await off.startRendering()).getChannelData(0);
}
async function runAnalysis(stemMap) {
  const dur = S.mixBuffer.duration, prog = (stage, p) => setAnalyzing(stage, p);
  setAnalyzing('Preparing audio', 0);
  const mix11 = await renderMono([S.mixBuffer], 11025, dur);
  let payload;
  if (stemMap) {
    const pitched = ['bass', 'guitar', 'piano', 'other'].map(k => stemMap[k]).filter(Boolean);
    const harm11 = await renderMono(pitched, 11025, dur);
    const bass11 = stemMap.bass ? await renderMono([stemMap.bass], 11025, dur) : harm11;
    const drums11 = stemMap.drums ? await renderMono([stemMap.drums], 11025, dur) : null;
    const drums22 = await renderMono([stemMap.drums || S.mixBuffer], 22050, dur);
    payload = { mix11, harm11, bass11, drums11, drums22, duration: dur, drumsIsolated: !!stemMap.drums };
  } else {
    const drums22 = await renderMono([S.mixBuffer], 22050, dur);
    payload = { mix11, harm11: mix11, bass11: mix11, drums11: null, drums22, duration: dur, drumsIsolated: false };
  }
  // the listening models: beats and downbeats (Beat This!) and chords (BTC)
  let model = null;
  if (S.engine.models && S.song) {
    try {
      setAnalyzing('Listening for the beat', 0.02);
      const r = await tl.listen(S.song.id, 'song', await mixWav());
      if (r.ok) model = r.result; else if (r.error !== 'models-missing') toast('The listening models didn\'t run, so this uses the built-in analysis: ' + r.error, 4200);
    } catch (e) { console.warn(e); }
  }
  // trust the beat model unless its answer is clearly off (a tempo no song has, or bars of one beat)
  if (model && model.beats && model.beats.length >= 8) {
    const b = model.beats, ibi = []; for (let i = 1; i < b.length; i++) ibi.push(b[i] - b[i - 1]); ibi.sort((x, y) => x - y);
    const bpm = 60 / ibi[ibi.length >> 1];
    if (bpm >= 50 && bpm <= 220) payload.beats = Float64Array.from(b);
    if (payload.beats && model.downbeats && model.downbeats.length >= 2) {
      const d = model.downbeats, bars = []; for (let i = 1; i < d.length; i++) bars.push((d[i] - d[i - 1]) * bpm / 60); bars.sort((x, y) => x - y);
      const per = bars[bars.length >> 1]; if (!(per >= 1.8 && per <= 7.5)) model.downbeats = null;
    }
  }
  const R = await analyzeIn(payload, prog);
  if (model && model.downbeats && payload.beats) R.downbeats = Float32Array.from(model.downbeats);
  if (model && model.chords) { R.cprob = beatChordProbs(model.chords, R.beats, dur); R.clabels = model.chords.labels; }
  R.models = { beats: !!payload.beats, chords: !!R.cprob };
  setAnalyzing(null);
  return R;
}
// chord model frames averaged over each beat
function beatChordProbs(ch, beats, dur) {
  const P = b64ToF32(ch.data), L = ch.labels, nf = ch.frames, fps = ch.fps, nb = beats.length, out = new Float32Array(nb * L);
  const per = nb > 1 ? (beats[nb - 1] - beats[0]) / (nb - 1) : 0.5;
  for (let i = 0; i < nb; i++) {
    const t0 = beats[i], t1 = i + 1 < nb ? beats[i + 1] : Math.min(dur, t0 + per);
    const f0 = Math.max(0, Math.round(t0 * fps)), f1 = Math.min(nf, Math.max(f0 + 1, Math.round(t1 * fps)));
    let k = 0; for (let f = f0; f < f1; f++, k++) for (let l = 0; l < L; l++) out[i * L + l] += P[f * L + l];
    if (k) for (let l = 0; l < L; l++) out[i * L + l] /= k; else out[i * L + L - 1] = 1;
  }
  return out;
}
async function mixWav() {
  const off = new OfflineAudioContext(2, Math.ceil(S.mixBuffer.duration * 44100), 44100);
  const s = off.createBufferSource(); s.buffer = S.mixBuffer; s.connect(off.destination); s.start();
  return encodeWav(await off.startRendering());
}
const LISTEN_STAGE = { beats: 'Listening for the beat', chords: 'Listening for the chords', 'guitar-notes': 'Listening to the guitars', 'bass-notes': 'Listening to the bass', masks: 'Separating lead and rhythm' };
let listenStage = '';
tl.onListen(m => {
  if (!S.song || m.id !== S.song.id) return;
  if (m.event === 'stage') { listenStage = LISTEN_STAGE[m.stage] || 'Listening'; setAnalyzing(listenStage, S.analyzing ? S.analyzing.p : 0); }
  else if (m.event === 'progress') setAnalyzing(listenStage || 'Listening', m.value);
  else if (m.event === 'note') console.warn(m.message);
});
function setAnalyzing(stage, p) {
  S.analyzing = stage ? { stage, p } : null;
  const c = $('analyzeChip');
  if (!stage) { if (c) c.remove(); return; }
  const html = `<span class="spin-dot"></span>${esc(stage)} <b>${Math.round((p || 0) * 100)}%</b>`;
  if (c) c.innerHTML = html; else $('chips').insertAdjacentHTML('afterbegin', `<span class="chip accent" id="analyzeChip">${html}</span>`);
}

async function loadSong(id) {
  if (S.loading || S.separating) { if (S.separating) toast('Wait for the split to finish first.'); return; }
  S.loading = true;
  try {
    if (audio.playing) audio.pause();
    const { meta, bytes } = await tl.loadSong(id);
    S.song = { id, name: meta.name, meta };
    const st = meta.settings || {};
    Object.assign(S, { inst: st.inst || pref.get('inst', 'guitar'), voicing: st.voicing || 'open', transpose: st.transpose || 0, capo: st.capo || 0, smooth: st.smooth || 5, sevenths: pref.get('sevenths', true), dsens: st.dsens || 5, view: st.view || 'sheet', zoom: st.zoom || 1, speed: st.speed || 1, semis: st.semis || 0, guide: st.guide || 0,
      tabSrc: Object.assign({ guitar: 'chords', lead: 'notes', bass: 'notes' }, st.tabSrc || {}), tuning: st.tuning || pref.get('tuning', 'std'), btuning: st.btuning || pref.get('btuning', 'std') });
    if (window.extras) extras.onSongChange();
    S.loop = Object.assign({ on: false, a: 0, b: 0 }, st.loop || {}, { on: false });
    S.R = null; S.segs = []; S.bars = []; S.lines = []; S.dlines = []; S.ntab = null; S.stemMap = null; S.leadNotes = null; S.notes = null;
    $('welcome').hidden = true; $('song').hidden = false;
    $('songTitle').textContent = meta.name; $('chips').innerHTML = '';
    syncControls(); renderLibrary();
    const ac = audio.ctx();
    S.mixBuffer = await ac.decodeAudioData(bytes);
    audio.offset = 0;
    // stems from an earlier split
    let stemMap = null;
    if (Array.isArray(meta.stems) && meta.stems.length) {
      try { stemMap = await loadStems(id, meta.stems); } catch (e) { stemMap = null; toast('The split instruments couldn\'t be loaded. You can split the song again.'); }
      if (stemMap) try { await loadGuitarSplit(meta, stemMap); } catch (e) { console.warn('guitar split', e); }
    }
    S.stemMap = stemMap;
    setTracksFrom(stemMap, st.mixer);
    layoutTimeline(); renderSepUI(); renderTempoUI();
    if (S.speed !== 1 || S.semis !== 0) applyTempoKey();
    // analysis (cached in the library)
    const cached = meta.analysis && meta.analysis.v === ANALYSIS_VERSION && meta.analysis.fromStems === !!stemMap && cacheGood(meta.analysis) ? unpackR(meta.analysis) : null;
    S.R = cached || await runAnalysis(stemMap);
    if (!cached) await saveAnalysis();
    renderAll();
    refreshLibrary();
    if (stemMap && stemMap.guitar && !meta.guitars) splitGuitars('auto', { first: true }); else ensureNotes();
  } catch (e) {
    console.error(e); toast('Couldn\'t open this song: ' + (e.message || e), 4000);
    setAnalyzing(null);
  } finally { S.loading = false; }
}
async function saveAnalysis() {
  const R = S.R, kn = keyName();
  await tl.saveMeta(S.song.id, { analysis: packR(R), summary: { duration: R.duration, tempo: R.tempo, key: kn } });
}
async function loadStems(id, names) {
  const ac = audio.ctx(), map = {};
  await Promise.all(names.map(async n => { const ab = await tl.readStem(id, n); map[n] = await ac.decodeAudioData(ab); }));
  return map;
}
function setTracksFrom(stemMap, saved = {}) {
  const twoGuitars = !!(stemMap && stemMap.guitar1 && stemMap.guitar2);
  const list = stemMap
    ? STEMS.filter(s => stemMap[s.id] && !(twoGuitars && s.id === 'guitar') && (twoGuitars || !/^guitar\d$/.test(s.id))).map(s => ({ id: s.id, name: s.name, buffer: stemMap[s.id] }))
    : [{ id: 'mix', name: 'Full mix', buffer: S.mixBuffer }];
  for (const t of list) {
    // a guitar split or join keeps the mixer settings of the track it came from
    const sv = saved && (saved[t.id] || (/^guitar\d$/.test(t.id) ? saved.guitar : t.id === 'guitar' ? saved.guitar1 : null));
    if (sv) Object.assign(t, { vol: sv.vol ?? 0.8, mute: !!sv.mute, solo: !!sv.solo });
  }
  audio.setTracks(list);
  computePeaks();
}

/* ================= persistence of per-song settings ================= */
let saveT = null;
function persist() {
  if (!S.song) return;
  pref.set('inst', S.inst);
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    pref.set('sevenths', S.sevenths);
    const mixer = {}; for (const t of audio.tracks) mixer[t.id] = { vol: t.vol, mute: t.mute, solo: t.solo };
    tl.saveMeta(S.song.id, { settings: { inst: S.inst, voicing: S.voicing, transpose: S.transpose, capo: S.capo, smooth: S.smooth, sevenths: S.sevenths, dsens: S.dsens, view: S.view, zoom: S.zoom, loop: { a: S.loop.a, b: S.loop.b }, speed: S.speed, semis: S.semis, guide: S.guide, tabSrc: S.tabSrc, tuning: S.tuning, btuning: S.btuning, mixer } }).catch(() => {});
  }, 500);
}

/* ================= timeline ================= */
const TL = { pps: 1, width: 0, peaks: [], maxPeak: 1 };
function computePeaks() {
  const BLOCK = 256; let gmax = 1e-6;
  TL.peaks = audio.tracks.map(t => {
    const b = t.buffer, n = Math.ceil(b.length / BLOCK), out = new Float32Array(n), chs = [];
    for (let c = 0; c < b.numberOfChannels; c++) chs.push(b.getChannelData(c));
    for (let i = 0; i < n; i++) { let m = 0; const s0 = i * BLOCK, s1 = Math.min(b.length, s0 + BLOCK); for (const d of chs) for (let j = s0; j < s1; j += 2) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; } out[i] = m; if (m > gmax) gmax = m; }
    return { data: out, rate: b.sampleRate / BLOCK };
  });
  TL.maxPeak = gmax;
}
function layoutTimeline() {
  if (!S.mixBuffer) return;
  const lanes = $('tlLanes'), viewW = Math.max(200, lanes.clientWidth), dur = audio.duration();
  const dpr = window.devicePixelRatio || 1, maxZoom = Math.max(1, Math.floor(30000 / dpr / viewW));
  S.zoom = clamp(S.zoom, 1, Math.min(16, maxZoom));
  TL.pps = viewW / dur * S.zoom; TL.width = Math.max(viewW, Math.round(dur * TL.pps));
  $('tlInner').style.width = TL.width + 'px';
  renderTrackHeads(); renderRuler(); renderChordLane(); drawWaves(); renderLoop(); updateNow(true);
}
function renderTrackHeads() {
  $('tlHeads').innerHTML = `<div class="head-ruler"><span>${S.R ? 'Bars' : 'Time'}</span><span class="zoom"><button class="zb" data-z="-1" title="Zoom out (Ctrl+-)" aria-label="Zoom out">−</button><span class="zoom-v">${S.zoom === 1 ? 'Fit' : S.zoom + '×'}</span><button class="zb" data-z="1" title="Zoom in (Ctrl+=)" aria-label="Zoom in">+</button><button class="zb follow" aria-pressed="${S.follow}" title="Keep the playhead in view" aria-label="Follow playhead"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 8h8M8 4.5 11.5 8 8 11.5M13.5 3v10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></span></div><div class="head-chords">Chords</div>` + audio.tracks.map((t, i) => {
    const dim = !audio.audible(t) ? ' dim' : '';
    const gtr = /^guitar\d?$/.test(t.id), busy = gtr && S.guitarBusy;
    return `<div class="thead${dim}" data-i="${i}" style="--c:${stemColor(t.id)}"><div class="sw"></div>
      <div class="tn" title="${esc(trackTitle(t))}">${esc(t.name)}${i < 9 && audio.tracks.length > 1 ? `<kbd title="Press ${i + 1} to mute, Shift+${i + 1} to solo">${i + 1}</kbd>` : ''}</div>
      <div class="ms">${gtr ? `<button class="g${busy ? ' busy' : ''}" title="${t.id === 'guitar' ? 'Split into Guitar 1 and Guitar 2' : 'Guitar options'}" aria-label="Guitar options"><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M6 11V6.5M6 6.5 2.6 2.4M6 6.5l3.4-4.1M1.6 1.5h2.2M8.2 1.5h2.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ''}<button class="m" aria-pressed="${t.mute}" title="Mute ${esc(t.name)}">M</button><button class="s" aria-pressed="${t.solo}" title="Solo ${esc(t.name)}">S</button></div>
      <input type="range" min="0" max="1" step="0.01" value="${t.vol}" aria-label="${esc(t.name)} volume" style="--c:${stemColor(t.id)};--p:${t.vol * 100}%"></div>`;
  }).join('');
  $('tracks').innerHTML = audio.tracks.map((t, i) => `<div class="lane${audio.audible(t) ? '' : ' muted'}" data-i="${i}"><canvas></canvas></div>`).join('')
    + (audio.tracks.length === 1 ? `<div class="tl-hint" style="width:${$('tlLanes').clientWidth}px"><span class="stem-dots">${BASE_STEMS.map(s => `<i style="--c:${stemColor(s.id)}"></i>`).join('')}</span>Split into Instruments gives each one its own lane, so you can mute or solo it.</div>` : '');
  $('timeline').style.setProperty('--tlh', (26 + 34 + audio.tracks.length * 54 + (audio.tracks.length === 1 ? 50 : 0) + 14) + 'px');
}
$('tlHeads').addEventListener('click', e => {
  const row = e.target.closest('.thead'); if (!row) return; const t = audio.tracks[+row.dataset.i];
  if (e.target.closest('button.m')) toggleMute(+row.dataset.i);
  else if (e.target.closest('button.s')) toggleSolo(+row.dataset.i, e.altKey);
  else if (e.target.closest('button.g')) { const r = e.target.closest('button.g').getBoundingClientRect(); showCtx(r.left, r.bottom + 6, guitarItems()); }
});
$('tlHeads').addEventListener('contextmenu', e => {
  const row = e.target.closest('.thead'); if (!row) return; e.preventDefault();
  const i = +row.dataset.i, t = audio.tracks[i]; if (!t) return;
  const items = [
    { label: t.mute ? `Unmute ${t.name}` : `Mute ${t.name}`, run: () => toggleMute(i) },
    { label: t.solo ? `Unsolo ${t.name}` : `Solo ${t.name}`, run: () => toggleSolo(i) },
    { label: `Export ${t.id === 'mix' ? 'the song' : t.name} as WAV…`, run: () => window.exporter && exporter.open(t.id === 'mix' ? 'mix' : 'tracks', t.id) },
  ];
  const g = /^guitar\d?$/.test(t.id) ? guitarItems() : [];
  showCtx(e.clientX, e.clientY, g.length ? [...items, { sep: true }, ...g] : items);
});
$('tlHeads').addEventListener('input', e => {
  if (e.target.type !== 'range') return; const row = e.target.closest('.thead'), t = audio.tracks[+row.dataset.i];
  t.vol = +e.target.value; e.target.style.setProperty('--p', t.vol * 100 + '%'); audio.applyGains(); persist();
});
$('tlHeads').addEventListener('dblclick', e => { if (e.target.type === 'range') { const row = e.target.closest('.thead'), t = audio.tracks[+row.dataset.i]; t.vol = 0.8; e.target.value = 0.8; e.target.style.setProperty('--p', '80%'); audio.applyGains(); persist(); } });
function toggleMute(i) { const t = audio.tracks[i]; if (!t) return; t.mute = !t.mute; audio.applyGains(); refreshMixState(); persist(); }
function toggleSolo(i, exclusive) { const t = audio.tracks[i]; if (!t) return; const v = !t.solo; if (exclusive) audio.tracks.forEach(x => x.solo = false); t.solo = v; audio.applyGains(); refreshMixState(); persist(); }
function refreshMixState() {
  document.querySelectorAll('.thead').forEach(row => { const t = audio.tracks[+row.dataset.i]; row.classList.toggle('dim', !audio.audible(t)); row.querySelector('.m').setAttribute('aria-pressed', t.mute); row.querySelector('.s').setAttribute('aria-pressed', t.solo); });
  document.querySelectorAll('.lane').forEach(l => l.classList.toggle('muted', !audio.audible(audio.tracks[+l.dataset.i])));
}
function drawWaves() {
  const dpr = window.devicePixelRatio || 1, H = 54;
  document.querySelectorAll('.lane').forEach(lane => {
    const i = +lane.dataset.i, t = audio.tracks[i], pk = TL.peaks[i]; if (!t || !pk) return;
    const cv = lane.querySelector('canvas'); cv.width = Math.round(TL.width * dpr); cv.height = Math.round(H * dpr); cv.style.width = TL.width + 'px';
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const col = cssVar(`--st-${t.id}`) || cssVar('--accent'), alpha = +cssVar('--wave-alpha') || 0.9;
    const mid = H * 0.56, ampUp = mid - 5, ampDn = (H - mid) - 4, step = 2, perPx = pk.rate / TL.pps;
    const up = g.createLinearGradient(0, 4, 0, mid); up.addColorStop(0, col); up.addColorStop(1, col);
    const dn = g.createLinearGradient(0, mid, 0, H); dn.addColorStop(0, col); dn.addColorStop(1, 'transparent');
    const glow = cssVar('--wave-glow') === '1';
    for (let x = 0; x < TL.width; x += step) {
      const b0 = Math.floor(x * perPx), b1 = Math.max(b0 + 1, Math.floor((x + step) * perPx)); let m = 0;
      for (let b = b0; b < b1 && b < pk.data.length; b++) if (pk.data[b] > m) m = pk.data[b];
      const v = Math.sqrt(m / TL.maxPeak), hu = Math.max(0.6, v * ampUp), hd = Math.max(0.4, v * ampDn);
      if (glow) { g.globalAlpha = 0.16; g.fillStyle = col; g.fillRect(x - 1.5, mid - hu - 2.5, step + 2.4, hu + 2.5); }
      g.globalAlpha = alpha; g.fillStyle = up; g.fillRect(x, mid - hu, step - 0.6, hu);
      g.globalAlpha = alpha * 0.42; g.fillStyle = dn; g.fillRect(x, mid + 1, step - 0.6, hd);
    }
    g.globalAlpha = 1;
  });
}
function renderRuler() {
  const r = $('ruler'), pps = TL.pps; let h = '';
  if (S.R && S.bars.length) {
    const avgBar = S.bars.length > 2 ? (S.bars[S.bars.length - 1].t0 - S.bars[1].t0) / Math.max(1, S.bars.length - 2) : 2;
    const every = [1, 2, 4, 8, 16, 32].find(k => k * avgBar * pps >= 46) || 64;
    S.bars.forEach((b, i) => { const x = b.t0 * pps; if (i % every === 0) h += `<div class="tick" style="left:${x}px">${i + 1}</div>`; else if (avgBar * pps >= 7) h += `<div class="tick minor" style="left:${x}px"></div>`; });
  } else {
    const every = [1, 2, 5, 10, 15, 30, 60].find(k => k * pps >= 56) || 120;
    for (let t = 0; t < audio.duration(); t += every) h += `<div class="tick" style="left:${t * pps}px">${fmt(t)}</div>`;
  }
  r.innerHTML = h;
}
function renderChordLane() {
  const pps = TL.pps;
  $('chordLane').innerHTML = S.R ? S.segs.map((s, i) => {
    const x = s.t0 * pps, w = (s.t1 - s.t0) * pps, nm = chordName(s.l, effCapo()), hue = s.l.r < 0 ? 0 : (((s.l.r + T()) % 12 + 12) % 12) * 30;
    return `<div class="cseg${s.l.r < 0 ? ' nc' : ''}" data-i="${i}" style="left:${x + 1}px;width:${Math.max(2, w - 2)}px;--h:${hue}" title="${esc(nm)} · ${fmt(s.t0)} (double-click to loop)">${w > 26 ? esc(nm) : ''}</div>`;
  }).join('') : '';
  $('tlHeads').querySelector('.head-chords').innerHTML = S.R ? `Chords <span class="mono" style="color:var(--muted);font-weight:400">${new Set(S.segs.filter(s => s.l.r >= 0).map(s => s.l.r + ':' + s.l.q)).size}</span>` : 'Chords';
}
$('chordLane').addEventListener('click', e => { const c = e.target.closest('.cseg'); if (c) audio.seek(S.segs[+c.dataset.i].t0); });
$('chordLane').addEventListener('dblclick', e => { const c = e.target.closest('.cseg'); if (!c) return; const s = S.segs[+c.dataset.i]; setLoop(s.t0, s.t1, true); });
$('tracks').addEventListener('mousedown', e => { if (e.button !== 0) return; const x = e.clientX - $('tlInner').getBoundingClientRect().left; audio.seek(x / TL.pps); });
// drag on the ruler to set a loop; a click seeks
$('ruler').addEventListener('mousedown', e => {
  if (e.button !== 0) return;
  const inner = $('tlInner'), x0 = e.clientX - inner.getBoundingClientRect().left, t0 = x0 / TL.pps; let moved = false;
  const move = ev => { const x = ev.clientX - inner.getBoundingClientRect().left; if (Math.abs(x - x0) > 4) moved = true; if (!moved) return; let a = t0, b = x / TL.pps; if (b < a) [a, b] = [b, a]; if (!ev.altKey) { a = snap(a); b = snap(b); } S.loop = { on: true, a: clamp(a, 0, audio.duration()), b: clamp(b, 0, audio.duration()) }; renderLoop(); };
  const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); if (!moved) audio.seek(t0); else setLoop(S.loop.a, S.loop.b, true); };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
});
function snap(t) { if (!S.R) return t; const B = S.R.beats; let best = t, bd = 1e9; for (let i = 0; i < B.length; i++) { const d = Math.abs(B[i] - t); if (d < bd) { bd = d; best = B[i]; } } return bd < 0.35 ? best : t; }
function setLoop(a, b, on) {
  if (b - a < 0.1) { S.loop.on = false; } else S.loop = { on, a, b };
  renderLoop(); audio.relaunch(); persist();
}
function renderLoop() {
  const L = S.loop, r = $('loopRegion'), has = L.b - L.a > 0.1;
  r.hidden = !has; if (has) { r.style.left = L.a * TL.pps + 'px'; r.style.width = (L.b - L.a) * TL.pps + 'px'; r.classList.toggle('off', !L.on); }
  $('loopBtn').setAttribute('aria-pressed', L.on && has);
  $('loopLabel').textContent = has ? `${fmt(L.a)}–${fmt(L.b)}` : 'Loop';
  markLoopBars();
}
function toggleLoop() {
  const L = S.loop;
  if (L.b - L.a > 0.1) { L.on = !L.on; renderLoop(); audio.relaunch(); }
  else loopCurrentBar();
}
function loopCurrentBar() { const bi = barAt(audio.now()); if (bi < 0) return; const b = S.bars[bi]; setLoop(b.t0, b.t1, true); toast(`Looping bar ${bi + 1}`); }
function zoomBy(dir) {
  const i = ZOOMS.indexOf(S.zoom), j = clamp((i < 0 ? 0 : i) + dir, 0, ZOOMS.length - 1);
  const lanes = $('tlLanes'), t = audio.now(), before = t * TL.pps - lanes.scrollLeft;
  S.zoom = ZOOMS[j]; layoutTimeline(); lanes.scrollLeft = t * TL.pps - before; persist();
}
$('tlHeads').addEventListener('click', e => { const z = e.target.closest('.zb'); if (!z) return; if (z.classList.contains('follow')) { S.follow = !S.follow; z.setAttribute('aria-pressed', S.follow); } else zoomBy(+z.dataset.z); });
$('tlLanes').addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); } }, { passive: false });
$('loopBtn').onclick = toggleLoop;
$('playBtn').onclick = togglePlay;
let resizeT; new ResizeObserver(() => { clearTimeout(resizeT); resizeT = setTimeout(layoutTimeline, 60); }).observe($('tlLanes'));

/* ================= now / position ================= */
function barAt(t) { const B = S.bars; if (!B.length) return -1; let lo = 0, hi = B.length - 1; if (t < B[0].t0) return 0; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (B[m].t0 <= t) lo = m; else hi = m - 1; } return lo; }
function segAt(t) { const G = S.segs; let lo = 0, hi = G.length - 1; if (!G.length) return -1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (G[m].t0 <= t) lo = m; else hi = m - 1; } return lo; }
let lastSeg = -2, lastBar = -2, lastStep = -2;
function updateNow(force) {
  if (!S.mixBuffer) return;
  const t = audio.now(), x = t * TL.pps;
  $('clock').textContent = fmtClock(t); $('dur').textContent = '/ ' + fmt(audio.duration());
  $('playhead').style.transform = `translateX(${x}px)`;
  if (audio.playing && S.follow) { const l = $('tlLanes'), w = l.clientWidth; if (x > l.scrollLeft + w * 0.85 || x < l.scrollLeft) l.scrollLeft = Math.max(0, x - w * 0.2); }
  if (!S.R) return;
  const bi = barAt(t), b = S.bars[bi];
  if (b) { const beat = clamp(segBeat(t, b), 1, 4); $('barpos').textContent = `Bar ${bi + 1} · ${beat}`; }
  if (S.inst === 'drums' && S.hits && b) {
    const nst = (b.b1 - b.b0) * 4, step = audio.playing ? clamp(Math.floor((t - b.t0) / (b.t1 - b.t0) * nst), 0, nst - 1) : -1;
    if (force || bi !== lastBar || step !== lastStep) {
      lastStep = step; const nx = S.bars[bi + 1]; $('now').classList.add('drums');
      $('now').innerHTML = `<div class="now-chord" style="font-size:52px">Bar ${bi + 1}</div><div class="now-next">${nx ? `Next bar at ${fmt(nx.t0)}` : 'Last bar'}</div><div style="margin-top:6px">${drumGrid(barPattern(b, S.hits), step, 12)}</div><div class="now-scale">HH hi-hat or cymbal · SD snare · BD kick</div>`;
    }
  } else {
    const si = segAt(t);
    if (force || si !== lastSeg) {
      lastSeg = si; const s = S.segs[si]; $('now').classList.remove('drums');
      if (s) {
        const nx = S.segs.slice(si + 1).find(z => z.l.r >= 0), cp = effCapo();
        $('now').innerHTML = `<div class="now-chord${s.l.r < 0 ? ' nc' : ''}">${esc(s.l.r < 0 ? 'No chord' : chordName(s.l, cp))}</div>
          <div class="now-next">${nx ? `Next <b>${esc(chordName(nx.l, cp))}</b> at ${fmt(nx.t0)}` : 'End of song'}</div>
          <div class="now-diagram">${visual(s.l)}<code>${esc(shapeText(s.l))}</code></div>
          ${S.inst === 'lead' ? `<div class="now-scale">Solo with <b>${esc(soloScale().name)}</b></div>` : ''}`;
        document.querySelectorAll('.cseg.cur').forEach(e => e.classList.remove('cur'));
        const el = $('chordLane').querySelector(`.cseg[data-i="${si}"]`); if (el) el.classList.add('cur');
      }
    }
  }
  if (force || bi !== lastBar) { lastBar = bi; highlightBar(bi); }
}
function segBeat(t, b) { const B = S.R.beats; let k = b.b0; while (k + 1 < b.b1 && B[k + 1] <= t) k++; return k - b.b0 + 1; }
function highlightBar(bi) {
  document.querySelectorAll('.bar-cell.cur, .tabview pre.cur').forEach(e => e.classList.remove('cur'));
  if (bi < 0) return;
  const barStart = Math.floor(bi / 4) * 4, k = bi - barStart;
  const li = S.lines.findIndex(ln => ln.reps.includes(barStart));
  const scrollable = audio.playing;
  if (li >= 0 && S.view === 'sheet') { const el = document.querySelector(`.line[data-li="${li}"] .bar-cell[data-k="${k}"]`); if (el) { el.classList.add('cur'); if (scrollable) nearView(el); } }
  const lines = S.inst === 'drums' ? S.dlines : S.ntab ? S.ntab.lines : S.lines, tli = lines.findIndex(ln => ln.reps.includes(barStart));
  if (tli >= 0 && S.view === 'tab') { const pre = document.querySelector(`.tabview pre[data-li="${tli}"]`); if (pre) { pre.classList.add('cur'); if (scrollable) nearView(pre); } }
}
function nearView(el) { const box = $('chartBody').getBoundingClientRect(), r = el.getBoundingClientRect(); if (r.top < box.top + 10 || r.bottom > box.bottom - 10) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
function markLoopBars() {
  document.querySelectorAll('.bar-cell.inloop').forEach(e => e.classList.remove('inloop'));
  const L = S.loop; if (!L.on || L.b - L.a < 0.1 || !S.lines.length) return;
  S.lines.forEach((ln, li) => ln.reps.forEach(r => ln.bars.forEach((_, k) => { const b = S.bars[r + k]; if (b && b.t0 < L.b - 0.05 && b.t1 > L.a + 0.05) { const el = document.querySelector(`.line[data-li="${li}"] .bar-cell[data-k="${k}"]`); if (el) el.classList.add('inloop'); } })));
}

/* ================= chart ================= */
function renderAll() {
  if (!S.R) return;
  rebuild(); syncControls();
  renderChips(); renderTrackHeads(); renderRuler(); renderChordLane(); drawWaves(); renderChart(); renderLoop();
  lastSeg = lastBar = lastStep = -2; updateNow(true);
}
function renderChips() {
  const R = S.R, uniq = new Set(S.segs.filter(s => s.l.r >= 0).map(s => s.l.r + ':' + s.l.q));
  let sugg = '';
  if (S.inst === 'guitar' && S.voicing === 'open') {
    const weight = new Map(), ls = [];
    for (const s of S.segs) if (s.l.r >= 0) { const k = s.l.r + ':' + s.l.q; if (!weight.has(k)) ls.push(s.l); weight.set(k, (weight.get(k) || 0) + (s.b1 - s.b0)); }
    const cost = c => { let x = 0; for (const l of ls) { const sh = shapeFor(l, c); if (sh && !sh.includes(0)) x += weight.get(l.r + ':' + l.q); } return x; };
    let best = S.capo, bc = cost(S.capo); for (let c = 0; c <= 7; c++) { const v = cost(c); if (v < bc * 0.8) { bc = v; best = c; } }
    if (best !== S.capo) sugg = `<button class="chip accent" id="capoSugg" data-capo="${best}" title="Fewer barre chords">Easier <b>${best ? 'capo ' + best : 'no capo'}</b></button>`;
  }
  const analyzing = $('analyzeChip')?.outerHTML || '';
  $('chips').innerHTML = analyzing +
    `<span class="chip">Key <b>${esc(keyName())}</b></span><span class="chip">Tempo <b>${Math.round(R.tempo)} BPM</b></span><span class="chip">Length <b>${fmt(R.duration)}</b></span>` +
    (S.inst === 'drums' ? `<span class="chip">Grid <b>16ths</b></span>` : `<span class="chip">Chords <b>${uniq.size}</b></span>`) +
    (['guitar', 'lead', 'bass'].includes(S.inst) ? `<span class="chip">Solo scale <b>${esc(soloScale().name)}</b></span>` : '') +
    (S.ntab ? `<span class="chip" title="The tab shows the notes this part plays">Tab from <b>${S.notes ? 'note model' : 'Guitar 2 track'}</b></span>` : '') +
    (R.models && R.models.chords ? `<span class="chip" title="Chords from the BTC chord model${R.models.beats ? ', beats and bars from the Beat This! model' : ''}">Listening models <b>✓</b></span>` : '') +
    (effCapo() ? `<span class="chip">Capo <b>${S.capo}</b></span>` : '') + sugg +
    (R.fromStems ? `<span class="chip" title="Chords, bass and drums were read from the separated instruments">From stems <b>✓</b></span>` : '');
  const cs = $('capoSugg'); if (cs) cs.onclick = () => { S.capo = +cs.dataset.capo; syncControls(); renderAll(); persist(); };
}
function renderChart() {
  const cp = effCapo();
  // chord sheet
  $('sheet').innerHTML = S.lines.map((ln, li) => `<div class="line" data-li="${li}"><div class="t">${fmt(ln.bars[0].t0)}</div>` +
    [0, 1, 2, 3].map(k => { const b = ln.bars[k]; if (!b) return `<div class="bar-cell" style="border-color:transparent;cursor:default"></div>`;
      return `<div class="bar-cell" data-k="${k}">${b.cells.map((c, i) => c.l.r < 0 ? `<span class="c nc">—</span>` : `<span class="c${i ? ' sub' : ''}">${esc(chordName(c.l, cp))}</span>`).join('')}</div>`; }).join('') +
    `<div class="rep">${ln.reps.length > 1 ? '×' + ln.reps.length : ''}</div></div>`).join('') || '<div class="empty-note">No chords found.</div>';
  // tab
  $('tab').innerHTML = S.inst === 'drums'
    ? (S.dlines.length ? S.dlines.map((ln, li) => `<pre data-li="${li}">${esc(drumSystem(ln))}</pre>`).join('') : '<div class="empty-note">No drum data.</div>')
    : S.ntab
      ? `<div class="tab-note"><i style="--c:${stemColor(S.inst === 'lead' ? 'guitar2' : S.inst === 'bass' ? 'bass' : 'guitar1')}"></i>${S.notes ? `What ${esc(S.ntab.who)} plays, read by the note model, in ${esc(S.ntab.tun.name)} tuning.` : `Notes read from the Guitar 2 track, in ${esc(S.ntab.tun.name)} tuning.`} Automatic, so check by ear.</div>` + S.ntab.lines.map((ln, li) => `<pre data-li="${li}"${ln.rest ? ' class="rest"' : ''}>${esc(noteSystem(ln))}</pre>`).join('')
      : (S.inst === 'lead' ? `<div class="tab-note"><i style="--c:var(--st-guitar2)"></i>${S.leadBusy || S.guitarBusy || S.notesBusy ? 'Reading the notes Guitar 2 plays…' : S.stemMap?.guitar ? 'These are chord tones to play over each chord. Split the guitars (the fork button on the Guitar track) to get the notes Guitar 2 actually plays.' : 'These are chord tones to play over each chord. Split the song into instruments to get the notes the 2nd guitar actually plays.'}</div>` : (S.notesBusy && S.tabSrc[S.inst] === 'notes' ? '<div class="tab-note">Reading the notes…</div>' : '')) + S.lines.map((ln, li) => `<pre data-li="${li}">${esc(tabSystem(ln))}</pre>`).join('');
  // shapes
  if (S.inst === 'drums') {
    const cnt = new Map(); if (S.hits) for (const b of S.bars) { if (b.b1 - b.b0 !== 4) continue; const p = barPattern(b, S.hits), k = p.join('/'); if (!/[xo]/.test(k)) continue; const e = cnt.get(k) || { p, n: 0, t: b.t0 }; e.n++; cnt.set(k, e); }
    const top = [...cnt.values()].sort((a, b) => b.n - a.n).slice(0, 6);
    $('shapes').innerHTML = top.map((e, i) => `<div class="groove"><div class="gn">${i === 0 ? 'Main groove' : 'Groove ' + (i + 1)} <span>· ${e.n} bars · first at ${fmt(e.t)}</span></div>${drumGrid(e.p)}</div>`).join('') || '<div class="empty-note">No steady groove found.</div>';
  } else {
    const seen = new Set(), uniq = [];
    for (const s of S.segs) { if (s.l.r < 0) continue; const k = s.l.r + ':' + s.l.q; if (!seen.has(k)) { seen.add(k); uniq.push(s.l); } }
    uniq.sort((a, b) => ((a.r + T() - cp + 24) % 12) - ((b.r + T() - cp + 24) % 12));
    $('shapes').innerHTML = (S.inst === 'lead' ? `<div class="groove" style="flex-basis:100%"><div class="gn">Solo over it: ${esc(soloScale().name)} <span>· filled dots are the root</span></div><div style="overflow-x:auto">${scaleBoard()}</div></div>` : '') +
      uniq.map(l => `<div class="shape-card"><div class="sn">${esc(chordName(l, cp))}</div>${visual(l)}<code>${esc(shapeText(l))}</code></div>`).join('');
  }
  $('viewTab').textContent = S.inst === 'piano' ? 'Notes' : S.inst === 'drums' ? 'Drum Tab' : 'Tab';
  $('viewShapes').textContent = S.inst === 'drums' ? 'Grooves' : S.inst === 'piano' ? 'Voicings' : 'Shapes';
  if (window.renderVexTab) window.renderVexTab();
  showView();
}
function showView() {
  for (const [id, v] of [['viewSheet', 'sheet'], ['viewTab', 'tab'], ['viewShapes', 'shapes']]) $(id).setAttribute('aria-pressed', S.view === v);
  $('sheet').hidden = S.view !== 'sheet'; $('tab').hidden = S.view !== 'tab'; $('shapes').hidden = S.view !== 'shapes';
  lastBar = -2; updateNow(true); markLoopBars();
  const cur = document.querySelector(S.view === 'tab' ? '.tabview pre.cur' : S.view === 'sheet' ? '.bar-cell.cur' : null); if (cur) nearView(cur);
}
$('sheet').addEventListener('click', e => { const c = e.target.closest('.bar-cell[data-k]'); if (!c) return; const ln = S.lines[+c.closest('.line').dataset.li]; const b = ln.bars[+c.dataset.k]; if (e.shiftKey) setLoop(b.t0, b.t1, true); else audio.seek(b.t0); });
$('sheet').addEventListener('dblclick', e => { const c = e.target.closest('.bar-cell[data-k]'); if (!c) return; const ln = S.lines[+c.closest('.line').dataset.li]; const b = ln.bars[+c.dataset.k]; setLoop(b.t0, b.t1, true); });
$('viewSheet').onclick = () => { S.view = 'sheet'; showView(); persist(); };
$('viewTab').onclick = () => { S.view = 'tab'; showView(); persist(); };
$('viewShapes').onclick = () => { S.view = 'shapes'; showView(); persist(); };

function syncControls() {
  document.querySelectorAll('#instSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.inst === S.inst));
  const drums = S.inst === 'drums', notesOn = !!(S.R && notesFor(S.inst));
  const haveNotes = S.inst === 'guitar' ? !!S.notes?.guitar1?.length : S.inst === 'bass' ? !!S.notes?.bass?.length : false;
  $('srcTool').hidden = !haveNotes; $('srcChords').setAttribute('aria-pressed', !notesOn); $('srcNotes').setAttribute('aria-pressed', notesOn);
  $('tuneTool').hidden = !notesOn;
  if (notesOn) { const fam = S.inst === 'bass' ? 'bass' : 'guitar', cur = tuningFor(S.inst).id; $('tuneSel').innerHTML = TUNINGS_TAB[fam].map(t => `<option value="${t.id}"${t.id === cur ? ' selected' : ''}>${esc(t.name)}</option>`).join(''); }
  $('voicingTool').hidden = S.inst !== 'guitar' || notesOn; $('capoTool').hidden = S.inst !== 'guitar' || notesOn;
  $('transTool').hidden = drums; $('smoothTool').hidden = drums; $('sevTool').hidden = drums; $('dsensTool').hidden = !drums;
  $('vOpen').setAttribute('aria-pressed', S.voicing === 'open'); $('vPower').setAttribute('aria-pressed', S.voicing === 'power');
  $('tOut').textContent = (S.transpose > 0 ? '+' : '') + S.transpose; $('cOut').textContent = S.capo;
  $('smooth').value = S.smooth; $('sev').checked = S.sevenths; $('dsens').value = S.dsens;
  for (const id of ['smooth', 'dsens']) $(id).style.setProperty('--p', ((+$(id).value - 1) / 9 * 100) + '%');
}
document.querySelectorAll('#instSeg button').forEach(b => b.onclick = () => { S.inst = b.dataset.inst; syncControls(); renderAll(); persist(); });
$('vOpen').onclick = () => { S.voicing = 'open'; syncControls(); renderAll(); persist(); };
$('vPower').onclick = () => { S.voicing = 'power'; syncControls(); renderAll(); persist(); };
$('tDown').onclick = () => { S.transpose = clamp(S.transpose - 1, -6, 6); syncControls(); renderAll(); persist(); };
$('tUp').onclick = () => { S.transpose = clamp(S.transpose + 1, -6, 6); syncControls(); renderAll(); persist(); };
$('cDown').onclick = () => { S.capo = clamp(S.capo - 1, 0, 9); syncControls(); renderAll(); persist(); };
$('cUp').onclick = () => { S.capo = clamp(S.capo + 1, 0, 9); syncControls(); renderAll(); persist(); };
$('smooth').oninput = e => { S.smooth = +e.target.value; syncControls(); renderAll(); persist(); };
$('dsens').oninput = e => { S.dsens = +e.target.value; syncControls(); renderAll(); persist(); };
$('sev').onchange = e => { S.sevenths = e.target.checked; renderAll(); persist(); };
$('srcChords').onclick = () => { S.tabSrc[S.inst] = 'chords'; renderAll(); syncControls(); persist(); };
$('srcNotes').onclick = () => { S.tabSrc[S.inst] = 'notes'; S.view = 'tab'; renderAll(); syncControls(); persist(); };
$('tuneSel').onchange = e => { if (S.inst === 'bass') { S.btuning = e.target.value; pref.set('btuning', S.btuning); } else { S.tuning = e.target.value; pref.set('tuning', S.tuning); } renderAll(); persist(); };

/* ================= splitting into instruments ================= */
function renderSepUI() {
  const split = audio.tracks.length > 1 && audio.tracks[0].id !== 'mix';
  $('splitBtn').hidden = split || S.separating;
  $('sepStatus').innerHTML = split ? `<span class="dots" title="Split into ${audio.tracks.length} instruments${S.song?.meta?.stemDevice ? ` on the ${S.song.meta.stemDevice === 'mps' ? 'GPU' : 'CPU'}` : ''}">${audio.tracks.map(t => `<i style="--c:${stemColor(t.id)}"></i>`).join('')}</span>` : '';
  renderEngineFoot();
}
function renderEngineFoot() {
  const f = $('engineFoot');
  if (!S.engine.installed) f.textContent = 'Instrument splitting and the listening models set themselves up the first time you split a song.';
  else if (!S.engine.models) { f.innerHTML = `<button class="foot-cta" id="getModels"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 8.5h2l1.5-4 2.5 8 2-6 1.2 2H14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Get the listening models</button><span>Sharper chords and beats, and tabs with every note.</span>`; $('getModels').onclick = () => openInstallSheet('models'); }
  else f.textContent = S.engine.beatModel ? 'Splitting and the listening models are set up.' : 'Splitting and the listening models are set up. The beat model is still to come, so beats use the built-in tracker.';
}
async function startSplit() {
  if (!S.song || S.separating || S.loading) return;
  if (audio.tracks.length > 1) { toast('This song is already split into instruments.'); return; }
  S.engine = await tl.engineStatus();
  if (!S.engine.installed) { openInstallSheet(); return; }
  await separate();
}
function sepPanel(html) { const p = $('sepPanel'); p.innerHTML = html; p.hidden = !html; }
function sepProgress(label, v, sub) {
  sepPanel(`<h4>Splitting into instruments</h4><p id="sepMsg">${esc(label)}${sub ? `<br><span style="color:var(--muted)">${esc(sub)}</span>` : ''}</p>
    <div class="row"><div class="bar"><i style="width:${Math.round(v * 100)}%"></i></div><span class="mono" style="color:var(--muted);font-size:11.5px;min-width:34px;text-align:right">${Math.round(v * 100)}%</span><button class="btn" id="sepCancel">Cancel</button></div>`);
  $('sepCancel').onclick = () => tl.cancelSeparation(S.song.id);
}
function encodeWav(buffer) {
  const ch = 2, n = buffer.length, sr = buffer.sampleRate, out = new ArrayBuffer(44 + n * ch * 2), v = new DataView(out);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L; let o = 44;
  for (let i = 0; i < n; i++) { const a = clamp(L[i], -1, 1), b = clamp(R[i], -1, 1); v.setInt16(o, a < 0 ? a * 0x8000 : a * 0x7fff, true); v.setInt16(o + 2, b < 0 ? b * 0x8000 : b * 0x7fff, true); o += 4; }
  return out;
}
async function separate(opts = {}) {
  const id = S.song.id; S.separating = true; renderSepUI();
  const tPrep = Date.now();
  let tick = setInterval(() => sepProgress('Preparing the audio', 0.02, `Resampling to 44.1 kHz · ${Math.round((Date.now() - tPrep) / 1000)} s`), 3000);
  let wav = null, unsub = null;
  try {
    try {
      wav = await mixWav();
    } catch (e) {
      console.warn('Web Audio mix failed, preparing the WAV with the engine:', e);
      wav = await tl.prepareWav(id);
    }
    clearInterval(tick); tick = null;
    const t0 = Date.now();
    unsub = tl.onSeparation(m => {
      if (m.id !== id) return;
      if (m.event === 'stage') {
        if (m.stage === 'loading') sepProgress('Starting the engine', 0.04);
        if (m.stage === 'model') sepProgress('Loading the model', 0.08, 'The first split downloads it, about 80 MB.');
        if (m.stage === 'model-download') sepProgress('Downloading the model', 0.1, 'This happens once.');
        if (m.stage === 'separating') sepProgress('Listening for each instrument', 0.12, m.device === 'mps' ? 'Using the GPU.' : 'Using the CPU.');
        if (m.stage === 'writing') sepProgress('Saving the instruments', 0.97);
      } else if (m.event === 'progress') {
        const el = Date.now() - t0, v = 0.12 + 0.84 * m.value, eta = m.value > 0.05 ? Math.round(el / m.value * (1 - m.value) / 1000) : null;
        sepProgress('Listening for each instrument', v, eta != null ? `About ${eta > 90 ? Math.round(eta / 60) + ' min' : eta + ' s'} left.` : '');
      } else if (m.event === 'note') toast(m.message, 4000);
    });
    const r = await tl.separate(id, wav, opts);
    if (!r.ok) {
      if (r.error === 'engine-missing') { sepPanel(''); openInstallSheet(); return; }
      sepPanel(`<h4>The split didn't finish</h4><p>${esc(r.error)}</p><div class="row" style="justify-content:flex-end"><button class="btn" id="sepClose">Close</button><button class="btn primary" id="sepRetry">Try Again</button></div>`);
      $('sepClose').onclick = () => sepPanel(''); $('sepRetry').onclick = () => { sepPanel(''); startSplit(); };
      return;
    }
    sepProgress('Loading the instruments', 0.99);
    const { meta } = await tl.loadSong(id); S.song.meta = meta;
    const stemMap = await loadStems(id, r.stems);
    const wasPlaying = audio.playing, at = audio.now();
    S.stemMap = stemMap; S.leadNotes = null; S.notes = null; S.ntab = null;
    setTracksFrom(stemMap, {}); audio.offset = at;
    layoutTimeline(); sepPanel('');
    if (S.speed !== 1 || S.semis !== 0) applyTempoKey();
    S.R = await runAnalysis(stemMap); await saveAnalysis();
    renderAll(); refreshLibrary();
    if (wasPlaying) audio.play();
    if (window.extras) extras.afterSplit();
    toast(`Split into ${r.stems.length} instruments. Press a number key to mute one.`, 3600);
    if (stemMap.guitar) splitGuitars('auto', { first: true });
  } catch (e) {
    sepPanel(`<h4>The split didn't finish</h4><p>${esc(e.message || e)}</p><div class="row" style="justify-content:flex-end"><button class="btn" id="sepClose">Close</button><button class="btn primary" id="sepRetry">Try Again</button></div>`);
    $('sepClose').onclick = () => sepPanel(''); $('sepRetry').onclick = () => { sepPanel(''); startSplit(); };
  } finally {
    if (tick) clearInterval(tick);
    if (unsub) unsub();
    S.separating = false; renderSepUI();
  }
}
$('splitBtn').onclick = startSplit;

/* ================= two guitars: split the guitar stem by stereo position ================= */
let gWorker = null, gJob = 0;
function guitarSplitIn(payload, onProgress) {
  if (!gWorker) gWorker = new Worker('guitars.js');
  const job = ++gJob;
  return new Promise((resolve, reject) => {
    const h = e => { const m = e.data; if (m.job !== job) return; if (m.type === 'progress') { onProgress(m.p); return; } gWorker.removeEventListener('message', h); m.type === 'done' ? resolve(m) : reject(new Error(m.message)); };
    gWorker.addEventListener('message', h);
    gWorker.postMessage(Object.assign({ job }, payload), [payload.L.buffer, payload.R.buffer]);
  });
}
// guitar 2 is stored; guitar 1 is the original guitar minus guitar 2, so the pair always adds back up exactly
function deriveGuitars(full, part, swap) {
  const ac = audio.ctx(), rest = ac.createBuffer(full.numberOfChannels, full.length, full.sampleRate);
  for (let c = 0; c < full.numberOfChannels; c++) {
    const a = full.getChannelData(c), b = part.getChannelData(Math.min(c, part.numberOfChannels - 1)), o = rest.getChannelData(c), n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) o[i] = a[i] - b[i];
    for (let i = n; i < a.length; i++) o[i] = a[i];
  }
  return swap ? [part, rest] : [rest, part];
}
async function loadGuitarSplit(meta, stemMap) {
  const g = meta.guitars; if (!stemMap.guitar || !g || g.v !== 1 || g.mode === 'none') return;
  const part = await audio.ctx().decodeAudioData(await tl.readStem(meta.id || S.song.id, 'guitar2'));
  [stemMap.guitar1, stemMap.guitar2] = deriveGuitars(stemMap.guitar, part, g.swap);
}
const PLACE = { center: 'in the middle', sides: 'on the sides', left: 'on the left', right: 'on the right', lead: 'playing lead', rhythm: 'playing rhythm' };
const OTHER_PLACE = { center: 'sides', sides: 'center', left: 'right', right: 'left', lead: 'rhythm', rhythm: 'lead' };
function guitarPlace(id) {
  const g = S.song?.meta?.guitars; if (!g || g.mode === 'none' || !g.which || (id !== 'guitar1' && id !== 'guitar2')) return '';
  const two = g.swap ? OTHER_PLACE[g.which] : g.which;
  return id === 'guitar2' ? two : OTHER_PLACE[two];
}
function trackTitle(t) { const p = guitarPlace(t.id); return p ? `${t.name}: the guitar ${PLACE[p]}` : t.name; }
async function useGuitarPart(song, part, meta) {
  const sm = S.stemMap;
  song.meta.guitars = meta; delete song.meta.leadNotes; await tl.saveMeta(song.id, { guitars: meta, leadNotes: null });
  [sm.guitar1, sm.guitar2] = deriveGuitars(sm.guitar, part, false);
  S.leadNotes = null; S.guitarBusy = false; rebuildTracks();
}
async function keepOneGuitar(song, reason) {
  const sm = S.stemMap, meta = { v: 1, mode: 'none', reason };
  song.meta.guitars = meta; delete song.meta.leadNotes; delete sm.guitar1; delete sm.guitar2;
  await tl.removeStem(song.id, 'guitar2'); await tl.saveMeta(song.id, { guitars: meta, leadNotes: null });
  S.guitarBusy = false; rebuildTracks();
}
function rebuildTracks() {
  const saved = {}; for (const t of audio.tracks) saved[t.id] = { vol: t.vol, mute: t.mute, solo: t.solo };
  const was = audio.playing, at = audio.now();
  setTracksFrom(S.stemMap, saved); audio.offset = at;
  layoutTimeline(); renderSepUI(); if (S.R) renderAll(); persist();
  if (S.speed !== 1 || S.semis !== 0) applyTempoKey().then(() => { if (was && !audio.playing && audio.tracks.every(t => t.pbuf)) audio.play(); });
  else if (was) audio.play();
}
async function splitGuitars(mode = 'auto', opt = {}) {
  const sm = S.stemMap, song = S.song; if (!sm || !sm.guitar || !song || S.guitarBusy) return;
  S.guitarBusy = true; renderTrackHeads(); if (S.inst === 'lead' && S.R) renderChart();
  const chip = p => { if (S.song === song) setAnalyzing('Separating the two guitars', p); };
  try {
    chip(0);
    let r = { mode: 'none', reason: 'one-place' };
    if (mode !== 'parts') {
      // first by where each guitar sits in the stereo mix
      const g = sm.guitar, L = g.getChannelData(0).slice(), R = (g.numberOfChannels > 1 ? g.getChannelData(1) : g.getChannelData(0)).slice();
      r = await guitarSplitIn({ L, R, sr: g.sampleRate, mode }, chip);
      if (S.song !== song) return;
    }
    // then, for guitars in the same place, by what they play: lead notes against rhythm chords
    if ((mode === 'parts' || (mode === 'auto' && r.mode === 'none' && r.reason !== 'silent')) && S.engine.models) {
      setAnalyzing('Separating lead and rhythm', 0);
      const p = await tl.listen(song.id, 'parts');
      if (S.song !== song) return;
      if (p.ok && p.result.mode === 'parts') {
        const part = await audio.ctx().decodeAudioData(await tl.readStem(song.id, 'guitar2'));
        await useGuitarPart(song, part, { v: 1, mode: 'parts', which: 'lead', swap: false });
        toast('Split the guitars by what they play. Guitar 2 is the one playing lead.', 3600);
        return;
      }
      if (!p.ok) toast('The note model didn\'t run: ' + p.error, 4200);
      r = { mode: 'none', reason: mode === 'parts' ? 'one-part' : r.reason };
    }
    if (r.mode === 'none') {
      await keepOneGuitar(song, r.reason);
      if (r.reason !== 'silent') toast(r.reason === 'one-part' ? 'There\'s no separate lead part to split off, so the guitars stay on one track.' : r.reason === 'one-side' ? 'The guitars all sit on one side of the mix, so they stay on one track.' : 'The guitars sit in the same place in the mix, so they stay on one track.', 4200);
    } else {
      const g = sm.guitar, ac = audio.ctx(), part = ac.createBuffer(2, r.L.length, g.sampleRate); part.copyToChannel(r.L, 0); part.copyToChannel(r.R, 1);
      await tl.writeStem(song.id, 'guitar2', encodeWav(part));
      await useGuitarPart(song, part, { v: 1, mode: r.mode, which: r.which, swap: false });
      toast(`Split the guitars. Guitar 2 is the one ${PLACE[r.which]}.`, 3600);
    }
  } catch (e) { console.error(e); toast('Couldn\'t split the guitars: ' + (e.message || e), 4200); }
  finally { S.guitarBusy = false; if (S.song === song) { setAnalyzing(null); renderTrackHeads(); ensureNotes(); } }
}
async function swapGuitars() {
  const sm = S.stemMap, g = S.song?.meta?.guitars; if (!sm?.guitar1 || !g) return;
  g.swap = !g.swap; [sm.guitar1, sm.guitar2] = [sm.guitar2, sm.guitar1];
  await tl.saveMeta(S.song.id, { guitars: g }); S.leadNotes = null; if (S.notesRaw) S.notes = assignNotes(S.notesRaw, g); rebuildTracks(); ensureNotes();
  toast(`Swapped. Guitar 2 is now the one ${PLACE[guitarPlace('guitar2')]}.`);
}
async function joinGuitars() {
  const sm = S.stemMap; if (!sm?.guitar1) return;
  const meta = { v: 1, mode: 'none', reason: 'joined' };
  S.song.meta.guitars = meta; delete S.song.meta.leadNotes; delete sm.guitar1; delete sm.guitar2; S.leadNotes = null;
  await tl.removeStem(S.song.id, 'guitar2'); await tl.saveMeta(S.song.id, { guitars: meta, leadNotes: null });
  rebuildTracks(); ensureNotes();
}
function guitarItems() {
  const sm = S.stemMap, g = S.song?.meta?.guitars; if (!sm?.guitar) return [{ note: 'Split the song into instruments to get a guitar track.' }];
  if (S.guitarBusy) return [{ note: 'Separating the two guitars…' }];
  const parts = { label: 'Split: lead against rhythm', check: g?.mode === 'parts', disabled: !S.engine.models, run: () => g?.mode !== 'parts' && splitGuitars('parts') };
  if (!sm.guitar1) return [
    { label: 'Split into Guitar 1 and Guitar 2', run: () => splitGuitars('auto') },
    { sep: true },
    { label: 'Split: middle against sides', run: () => splitGuitars('center') },
    { label: 'Split: left against right', run: () => splitGuitars('lr') },
    parts,
    { note: S.engine.models ? 'Middle and sides, or left and right, split by where each guitar sits in the mix. Lead against rhythm splits by what they play.' : 'Splits by where each guitar sits in the mix. Get the listening models to also split lead from rhythm by what they play.' },
  ];
  return [
    { label: 'Swap Guitar 1 and Guitar 2', run: swapGuitars },
    { sep: true },
    { label: 'Split: middle against sides', check: g.mode === 'center', run: () => g.mode !== 'center' && splitGuitars('center') },
    { label: 'Split: left against right', check: g.mode === 'lr', run: () => g.mode !== 'lr' && splitGuitars('lr') },
    parts,
    { sep: true },
    { label: 'Join into One Guitar Track', run: joinGuitars },
  ];
}
// The notes each part plays, from the note model (Basic Pitch) run on the guitar and bass stems. Every guitar note
// comes with how much of its sound went to Guitar 2, which decides whose tab it belongs in.
const lonely = ns => ns.filter((n, i) => (i > 0 && n.t0 - ns[i - 1].t1 < 2.5) || (i < ns.length - 1 && ns[i + 1].t0 - n.t1 < 2.5));
function medianPitch(ns) { const tot = ns.reduce((a, n) => a + n.t1 - n.t0, 0); let acc = 0; for (const n of [...ns].sort((a, b) => a.m - b.m)) { acc += n.t1 - n.t0; if (acc >= tot / 2) return n.m; } return 60; }
function assignNotes(res, g) {
  const mk = a => ({ t0: a[0], t1: a[1], m: a[2], a: a[3], sh: a[4] ?? 0 });
  const out = { bass: lonely((res.bass || []).map(mk)) }, all = (res.guitar || []).map(mk);
  if (res.guitarShares && g && g.mode !== 'none' && S.stemMap?.guitar1) {
    const two = n => g.swap ? 1 - n.sh : n.sh, clear = all.filter(n => two(n) > 0.5), med = clear.length ? medianPitch(clear) : 60;
    const pick = new Set(all.filter(n => (two(n) > 0.5 && n.m >= med - 12 && n.m <= med + 24) || (two(n) > 0.25 && n.m >= med - 9 && n.m <= med + 24)));
    out.guitar2 = lonely(all.filter(n => pick.has(n))); out.guitar1 = lonely(all.filter(n => !pick.has(n)));
  } else out.guitar1 = lonely(all);
  return out;
}
async function ensureNotes() {
  const song = S.song; if (!song) return;
  if (!S.engine.models || !S.stemMap) { S.notes = null; S.notesRaw = null; return ensureLeadNotes(); }
  const g = song.meta.guitars, key = g && g.mode !== 'none' ? `${g.mode}:${g.which}` : 'one', c = song.meta.notes;
  let res = c && c.v === 1 && c.key === key ? c.data : null;
  if (!res) {
    if (S.notesBusy) { S.notesAgain = true; return; }
    S.notesBusy = true; if (S.R) renderChart();
    try {
      const r = await tl.listen(song.id, 'notes');
      if (S.song !== song) return;
      if (!r.ok) { toast('The note model didn\'t run: ' + r.error, 4200); S.notes = null; return ensureLeadNotes(); }
      res = r.result; song.meta.notes = { v: 1, key, data: res }; tl.saveMeta(song.id, { notes: song.meta.notes }).catch(() => {});
    } finally { S.notesBusy = false; if (S.song === song) setAnalyzing(null); }
    if (S.notesAgain) { S.notesAgain = false; return ensureNotes(); }
  }
  S.notesRaw = res; S.notes = assignNotes(res, g); S.leadNotes = null;
  if (S.R) renderAll();
}
// the notes guitar 2 plays, for the Guitar 2 tab (built-in pitch tracker, used without the listening models)
async function ensureLeadNotes() {
  const song = S.song, g2 = S.stemMap?.guitar2, g = song?.meta?.guitars;
  if (!song || !g2 || !g || g.mode === 'none') { const had = !!S.leadNotes; S.leadNotes = null; if (had && S.R) renderAll(); return; }
  const key = `${g.mode}:${g.which}:${g.swap ? 1 : 0}:2`, cached = song.meta.leadNotes;
  let mel = null;
  if (cached && cached.v === 1 && cached.key === key) mel = b64ToF32(cached.data);
  else {
    if (S.leadBusy) return; S.leadBusy = true; if (S.inst === 'lead' && S.R) renderChart();
    try {
      const dur = S.mixBuffer.duration, v16 = await renderMono([g2], 16000, dur), whole = await renderMono([S.stemMap.guitar], 16000, dur);
      mel = await analyzeIn({ type: 'melody', vocals16: v16, opt: { fmin: 75, fmax: 1400, refPct: 0.98, gate: 0.15, whole, shareGate: 0.35, label: 'Reading Guitar 2' } }, (st, p) => { if (S.song === song) setAnalyzing(st, p); });
      if (S.song !== song) return;
      song.meta.leadNotes = { v: 1, key, hop: 0.02, data: f32ToB64(mel) };
      tl.saveMeta(song.id, { leadNotes: song.meta.leadNotes }).catch(() => {});
    } catch (e) { console.error(e); mel = null; }
    finally { S.leadBusy = false; if (S.song === song) setAnalyzing(null); }
  }
  if (S.song !== song) return;
  S.leadNotes = mel ? notesFromMelody(mel, 0.02) : null;
  if (S.R) renderAll();
}

// engine install sheet
let installKind = 'engine';
const INSTALL_TEXT = {
  engine: ['Set up instrument splitting', 'Splitting uses Demucs, an open-source model that separates vocals, drums, bass, guitar, piano and everything else. It runs entirely on this PC. The first time, Song CSI downloads it once: Python, PyTorch, the model and the listening models for beats, chords and notes, about 450 MB.'],
  models: ['Get the listening models', 'Three open-source models that run on this PC. Beat This! finds the beat and the first beat of every bar. BTC names the chords, sevenths included. Basic Pitch writes out the notes each guitar and the bass play, chords and bends too, and splits lead guitar from rhythm when they sit in the same place. Song CSI downloads them once, about 200 MB.'],
};
function openInstallSheet(kind = 'engine') {
  installKind = kind; const [t, p] = INSTALL_TEXT[kind];
  $('installTitle').textContent = t; $('installText').textContent = p;
  $('installSheet').hidden = false; $('installProg').hidden = true; $('installActions').hidden = false; $('installGo').disabled = false; $('installGo').textContent = 'Download and Set Up';
}
$('installCancel').onclick = () => { $('installSheet').hidden = true; };
$('installGo').onclick = async () => {
  $('installGo').disabled = true; $('installProg').hidden = false; $('installBar').style.width = '1%'; $('installMsg').textContent = 'Starting…';
  const unsub = tl.onEngine(m => { if (m.stage === 'error') return; $('installBar').style.width = Math.max(1, Math.round(m.value * 100)) + '%'; $('installMsg').textContent = m.message || ''; });
  const r = await (installKind === 'models' ? tl.installModels() : tl.installEngine()); unsub();
  if (r && r.ok && installKind === 'models') {
    S.engine = await tl.engineStatus(); renderEngineFoot(); $('installSheet').hidden = true;
    toast(S.engine.beatModel ? 'The listening models are ready.' : 'The chord and note models are ready. The beat model didn\'t download, so beats use the built-in tracker for now.', 4200);
    if (S.song && !S.loading) loadSong(S.song.id);
  }
  else if (r && r.ok) { S.engine = await tl.engineStatus(); renderEngineFoot(); $('installSheet').hidden = true; toast('Instrument splitting is ready.'); await separate(); }
  else { $('installMsg').textContent = 'Setup stopped: ' + ((r && r.error) || 'unknown error') + '. Check your internet connection and try again.'; $('installGo').disabled = false; $('installGo').textContent = 'Try Again'; }
};

/* ================= keyboard + menu ================= */
document.addEventListener('keydown', e => {
  if (!$('installSheet').hidden) { if (e.key === 'Escape') $('installSheet').hidden = true; return; }
  if (!$('exportSheet').hidden) return;
  const tag = e.target.tagName, typing = tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox';
  if (typing || e.metaKey || e.ctrlKey) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); return; }
  if (!S.song) return;
  if (e.target.type === 'range' && (e.key.startsWith('Arrow'))) return;
  const barLen = () => { const b = S.bars[barAt(audio.now())]; return b ? b.t1 - b.t0 : 2; };
  if (e.key === 'ArrowLeft') { e.preventDefault(); audio.seek(audio.now() - (e.shiftKey ? barLen() : 5)); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); audio.seek(audio.now() + (e.shiftKey ? barLen() : 5)); }
  else if (e.key === 'l' || e.key === 'L') { e.shiftKey ? loopCurrentBar() : toggleLoop(); }
  else if (e.key === 'Escape') { if (S.loop.on) { S.loop.on = false; renderLoop(); audio.relaunch(); } }
  else if (e.key === 'Home') audio.seek(S.loop.on ? S.loop.a : 0);
  else if (/^Digit[1-9]$/.test(e.code)) { const i = +e.code.slice(5) - 1; e.shiftKey ? toggleSolo(i, e.altKey) : toggleMute(i); }
});
tl.onMenu(cmd => {
  if (cmd === 'open') openDialog();
  else if (cmd === 'play') togglePlay();
  else if (cmd === 'back') audio.seek(audio.now() - 5);
  else if (cmd === 'fwd') audio.seek(audio.now() + 5);
  else if (cmd === 'loop') toggleLoop();
  else if (cmd === 'loopbar') loopCurrentBar();
  else if (cmd === 'separate') startSplit();
  else if (cmd === 'sidebar') { $('app').classList.toggle('noside'); setTimeout(layoutTimeline, 50); }
  else if (cmd === 'zoomin') zoomBy(1);
  else if (cmd === 'zoomout') zoomBy(-1);
  else if (cmd === 'export') { if (S.R) tl.saveText(`${S.song.name} - ${INSTR[S.inst].label} tab.txt`, exportText()).then(ok => ok && toast('Saved')); }
  else if (cmd === 'export-audio') { if (S.song && window.exporter) exporter.open(); }
});
tl.onOpenPath(p => openPath(p));
document.addEventListener('themechange', () => { drawWaves(); if (S.karaoke) {} });

/* ================= boot ================= */
(async () => {
  await refreshLibrary();
  try { S.engine = await tl.engineStatus(); } catch (e) {}
  renderEngineFoot();
})();
window.__tl = { S, audio, loadSong, startSplit, separate, layoutTimeline, splitGuitars, swapGuitars, joinGuitars, ensureNotes, renderAll };
