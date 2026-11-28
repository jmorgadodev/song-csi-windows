// Song CSI extras: instrument/mic input, recording, tuner and karaoke.
'use strict';
const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = m => NOTES[((Math.round(m) % 12) + 12) % 12];
const noteOct = m => Math.floor(Math.round(m) / 12) - 1;

/* ---------- pitch detection (YIN) on a short live buffer ---------- */
function yinPitch(buf, sr, fmin, fmax) {
  const W = Math.floor(buf.length / 2), tauMin = Math.max(2, Math.floor(sr / fmax)), tauMax = Math.min(W - 2, Math.ceil(sr / fmin));
  let e = 0; for (let i = 0; i < buf.length; i++) e += buf[i] * buf[i];
  const rms = Math.sqrt(e / buf.length); if (rms < 0.006) return null;
  const d = new Float32Array(tauMax + 2);
  for (let tau = 1; tau <= tauMax + 1; tau++) { let s = 0; for (let i = 0; i < W; i++) { const df = buf[i] - buf[i + tau]; s += df * df; } d[tau] = s; }
  let run = 0; d[0] = 1;
  for (let tau = 1; tau <= tauMax + 1; tau++) { run += d[tau]; d[tau] = run > 0 ? d[tau] * tau / run : 1; }
  let best = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) if (d[tau] < 0.12) { while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++; best = tau; break; }
  if (best < 0) { let mv = 1; for (let tau = tauMin; tau <= tauMax; tau++) if (d[tau] < mv) { mv = d[tau]; best = tau; } if (mv > 0.3) return null; }
  const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c, sh = den > 0 ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0;
  return { f: sr / (best + sh), conf: 1 - b, rms };
}
function decimate2(src, dst) { for (let i = 0; i < dst.length; i++) dst[i] = 0.5 * (src[2 * i] + src[2 * i + 1]); return dst; }

/* ================= input (instrument or mic) ================= */
const inp = {
  stream: null, src: null, gain: null, analyser: null, voiceBus: null, monitor: null, wet: null, on: false,
  deviceId: pref.get('inDevice', ''), monitorOn: pref.get('inMonitor', false), echo: pref.get('inEcho', 0), level: pref.get('inLevel', 1),
  tbuf: null, dbuf: null, meter: 0,
};
function makeReverbIR(ac, secs = 2.2) {
  const len = Math.floor(ac.sampleRate * secs), b = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) { const t = i / len; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * (i < ac.sampleRate * 0.012 ? 0 : 1); } }
  return b;
}
async function inputOn(deviceId = inp.deviceId) {
  try {
    const ok = await tl.micAccess();
    if (!ok) { toast('Song CSI needs microphone access. Allow it in Windows Settings → Privacy & security → Microphone.', 5200); return false; }
    const ac = audio.ctx(); await ac.resume();
    inputOff(true);
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    inp.stream = stream; inp.src = ac.createMediaStreamSource(stream);
    inp.gain = ac.createGain(); inp.gain.gain.value = inp.level;
    inp.analyser = ac.createAnalyser(); inp.analyser.fftSize = 8192; inp.analyser.smoothingTimeConstant = 0;
    inp.voiceBus = ac.createGain();
    const dry = ac.createGain(); dry.gain.value = 1;
    const conv = ac.createConvolver(); conv.buffer = makeReverbIR(ac);
    const delay = ac.createDelay(1); delay.delayTime.value = 0.19; const fb = ac.createGain(); fb.gain.value = 0.28; const dl = ac.createGain(); dl.gain.value = 0.5;
    inp.wet = ac.createGain(); inp.wet.gain.value = inp.echo * 0.9;
    inp.src.connect(inp.gain); inp.gain.connect(inp.analyser); inp.gain.connect(dry); dry.connect(inp.voiceBus);
    inp.gain.connect(inp.wet); inp.wet.connect(conv); conv.connect(inp.voiceBus); inp.wet.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(dl); dl.connect(inp.voiceBus);
    inp.monitor = ac.createGain(); inp.monitor.gain.value = inp.monitorOn ? 1 : 0; inp.voiceBus.connect(inp.monitor); inp.monitor.connect(audio.master);
    inp.tbuf = new Float32Array(inp.analyser.fftSize); inp.dbuf = new Float32Array(inp.analyser.fftSize / 2);
    inp.on = true;
    const tr = stream.getAudioTracks()[0]; inp.deviceId = tr?.getSettings?.().deviceId || deviceId || '';
    inp.label = tr?.label || 'Input';
    tr && (tr.onended = () => { inputOff(); toast('The input device was disconnected.'); });
    renderInputUI(); startMeter();
    return true;
  } catch (e) {
    console.error(e); inputOff();
    toast(e.name === 'NotAllowedError' ? 'Microphone access was refused. Allow it in Windows Settings → Privacy & security → Microphone.' : 'Couldn\'t open that input: ' + (e.message || e.name), 5200);
    return false;
  }
}
function inputOff(silent) {
  if (inp.stream) inp.stream.getTracks().forEach(t => t.stop());
  for (const k of ['src', 'gain', 'analyser', 'voiceBus', 'monitor', 'wet']) { try { inp[k] && inp[k].disconnect(); } catch (e) {} inp[k] = null; }
  inp.stream = null; inp.on = false;
  if (!silent) renderInputUI();
}
function setMonitor(on) { inp.monitorOn = on; pref.set('inMonitor', on); if (inp.monitor) inp.monitor.gain.setTargetAtTime(on ? 1 : 0, audio.ctx().currentTime, 0.02); renderInputUI(); }
function setEcho(v) { inp.echo = v; pref.set('inEcho', v); if (inp.wet) inp.wet.gain.setTargetAtTime(v * 0.9, audio.ctx().currentTime, 0.03); $('inEcho').value = v; $('kEcho').value = v; paintRange($('inEcho')); paintRange($('kEcho')); }
function paintRange(el) { const mn = +el.min || 0, mx = +el.max || 1; el.style.setProperty('--p', ((+el.value - mn) / (mx - mn) * 100) + '%'); }
function readInput() {
  if (!inp.on || !inp.analyser) return null;
  inp.analyser.getFloatTimeDomainData(inp.tbuf);
  let pk = 0; for (let i = inp.tbuf.length - 2048; i < inp.tbuf.length; i++) { const v = Math.abs(inp.tbuf[i]); if (v > pk) pk = v; }
  inp.meter = Math.max(pk, inp.meter * 0.86);
  return inp.tbuf;
}
let meterRAF = 0;
function startMeter() {
  cancelAnimationFrame(meterRAF);
  const loop = () => {
    if (!inp.on) { $('inputMeter').style.width = '0%'; $('kMeter').style.width = '0%'; return; }
    if (!tunerOpen && !S.karaoke) readInput();
    const db = 20 * Math.log10(inp.meter + 1e-6), w = clamp((db + 60) / 60, 0, 1) * 100 + '%';
    $('inputMeter').style.width = w; $('kMeter').style.width = w;
    $('inputMeter').classList.toggle('hot', inp.meter > 0.9); $('kMeter').classList.toggle('hot', inp.meter > 0.9);
    meterRAF = requestAnimationFrame(loop);
  };
  loop();
}
async function fillDevices() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    $('inDevice').innerHTML = devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Input ' + (i + 1))}</option>`).join('') || '<option value="">Default input</option>';
    if (inp.deviceId) $('inDevice').value = inp.deviceId;
  } catch (e) { $('inDevice').innerHTML = '<option value="">Default input</option>'; }
}
function renderInputUI() {
  $('inputBtn').classList.toggle('on', inp.on); $('inputLabel').textContent = inp.on ? (inp.monitorOn ? 'Input · monitoring' : 'Input on') : 'Input';
  $('inOn').hidden = inp.on; $('inOff').hidden = !inp.on; $('inMonitor').checked = inp.monitorOn;
  $('kMic').setAttribute('aria-pressed', inp.on); $('kMic').textContent = inp.on ? 'Mic On' : 'Turn On Mic';
}
function openInputPop() {
  const pop = $('inputPop'), r = $('inputBtn').getBoundingClientRect();
  pop.hidden = !pop.hidden; if (pop.hidden) return;
  pop.style.top = (r.bottom + 8) + 'px'; pop.style.left = Math.max(12, Math.min(innerWidth - pop.offsetWidth - 12, r.right - pop.offsetWidth)) + 'px';
  $('inGain').value = inp.level; $('inEcho').value = inp.echo; paintRange($('inGain')); paintRange($('inEcho'));
  renderInputUI(); fillDevices();
}
$('inputBtn').onclick = e => { e.stopPropagation(); openInputPop(); };
document.addEventListener('mousedown', e => { if (!$('inputPop').hidden && !e.target.closest('#inputPop') && !e.target.closest('#inputBtn')) $('inputPop').hidden = true; });
$('inOn').onclick = async () => { if (await inputOn($('inDevice').value)) { fillDevices(); pref.set('inDevice', inp.deviceId); } };
$('inOff').onclick = () => inputOff();
$('inDevice').onchange = async e => { inp.deviceId = e.target.value; pref.set('inDevice', inp.deviceId); if (inp.on) await inputOn(inp.deviceId); };
$('inGain').oninput = e => { inp.level = +e.target.value; pref.set('inLevel', inp.level); paintRange(e.target); if (inp.gain) inp.gain.gain.setTargetAtTime(inp.level, audio.ctx().currentTime, 0.02); };
$('inMonitor').onchange = e => setMonitor(e.target.checked);
$('inEcho').oninput = e => setEcho(+e.target.value);
$('recBacking').checked = pref.get('recBacking', true);
$('recBacking').onchange = e => pref.set('recBacking', e.target.checked);

/* ================= recording ================= */
const rec = { on: false, node: null, bus: null, sink: null, L: [], R: [], frames: 0, t0: 0, timer: 0 };
async function recStart() {
  if (rec.on || !S.song) return;
  const ac = audio.ctx(); await ac.resume();
  const backing = $('recBacking').checked;
  if (!inp.on && !backing) { toast('Turn on an input first, or record the song along with it.'); return; }
  rec.bus = ac.createGain();
  if (backing) audio.musicBus.connect(rec.bus);
  if (inp.voiceBus) inp.voiceBus.connect(rec.bus);
  rec.node = ac.createScriptProcessor(4096, 2, 2); rec.sink = ac.createGain(); rec.sink.gain.value = 0;
  rec.bus.connect(rec.node); rec.node.connect(rec.sink); rec.sink.connect(ac.destination);
  rec.L = []; rec.R = []; rec.frames = 0;
  rec.node.onaudioprocess = e => { const a = e.inputBuffer.getChannelData(0), b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a; rec.L.push(a.slice()); rec.R.push(b.slice()); rec.frames += a.length; };
  rec.on = true; rec.t0 = Date.now(); renderRec();
  rec.timer = setInterval(renderRec, 250);
  if (!audio.playing && backing) audio.play();
}
async function recStop() {
  if (!rec.on) return;
  rec.on = false; clearInterval(rec.timer);
  try { audio.musicBus.disconnect(rec.bus); } catch (e) {}
  try { inp.voiceBus && inp.voiceBus.disconnect(rec.bus); } catch (e) {}
  for (const n of [rec.bus, rec.node, rec.sink]) { try { n.disconnect(); } catch (e) {} }
  renderRec();
  if (rec.frames < audio.ctx().sampleRate * 0.5) { toast('That take was too short to save.'); return; }
  const sr = audio.ctx().sampleRate, n = rec.frames, out = new ArrayBuffer(44 + n * 4), v = new DataView(out);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
  let o = 44;
  for (let c = 0; c < rec.L.length; c++) { const a = rec.L[c], b = rec.R[c]; for (let i = 0; i < a.length; i++) { const x = clamp(a[i], -1, 1), y = clamp(b[i], -1, 1); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); v.setInt16(o + 2, y < 0 ? y * 0x8000 : y * 0x7fff, true); o += 4; } }
  rec.L = []; rec.R = [];
  const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`;
  const ok = await tl.saveBinary(`${S.song.name} - take ${stamp}.wav`, out);
  toast(ok ? 'Take saved' : 'Take not saved');
}
function renderRec() {
  for (const id of ['recBtn', 'kRec']) $(id).setAttribute('aria-pressed', rec.on);
  const secs = rec.on ? (Date.now() - rec.t0) / 1000 : 0;
  $('recLabel').textContent = rec.on ? fmt(secs) : 'Record';
  $('kRec').lastElementChild.textContent = rec.on ? `Stop · ${fmt(secs)}` : 'Record Take';
}
const toggleRec = () => rec.on ? recStop() : recStart();
$('recBtn').onclick = toggleRec; $('kRec').onclick = toggleRec;

/* ================= tuner ================= */
const TUNINGS = [
  { name: 'Chromatic', notes: [] },
  { name: 'Guitar · Standard', notes: [40, 45, 50, 55, 59, 64] },
  { name: 'Guitar · Drop D', notes: [38, 45, 50, 55, 59, 64] },
  { name: 'Guitar · E♭ Standard', notes: [39, 44, 49, 54, 58, 63] },
  { name: 'Guitar · D Standard', notes: [38, 43, 48, 53, 57, 62] },
  { name: 'Guitar · Drop C♯', notes: [37, 44, 49, 54, 58, 63] },
  { name: 'Guitar · Drop C', notes: [36, 43, 48, 53, 57, 62] },
  { name: 'Guitar · Open G', notes: [38, 43, 50, 55, 59, 62] },
  { name: 'Guitar · DADGAD', notes: [38, 45, 50, 55, 57, 62] },
  { name: 'Bass · Standard', notes: [28, 33, 38, 43] },
  { name: 'Bass · Drop D', notes: [26, 33, 38, 43] },
  { name: 'Bass · 5-string', notes: [23, 28, 33, 38, 43] },
  { name: 'Ukulele · GCEA', notes: [67, 60, 64, 69] },
];
let tunerOpen = false, tunerRAF = 0;
const tun = { ref: pref.get('tunerRef', 440), idx: pref.get('tunerIdx', 1), hist: [], needle: 0, lastSeen: 0 };
$('tuning').innerHTML = TUNINGS.map((t, i) => `<option value="${i}">${t.name}</option>`).join(''); $('tuning').value = tun.idx;
function buildGauge() {
  const cx = 200, cy = 210, r = 170; let g = '';
  const pt = (deg, rad) => [cx + rad * Math.sin(deg * Math.PI / 180), cy - rad * Math.cos(deg * Math.PI / 180)];
  g += `<defs><linearGradient id="gArc" x1="0" x2="1"><stop offset="0" stop-color="var(--st-vocals)"/><stop offset=".42" stop-color="var(--accent)"/><stop offset=".5" stop-color="var(--good)"/><stop offset=".58" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--st-vocals)"/></linearGradient>
    <filter id="gGlow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter></defs>`;
  const [ax, ay] = pt(-70, r), [bx, by] = pt(70, r);
  g += `<path d="M${ax} ${ay} A${r} ${r} 0 0 1 ${bx} ${by}" fill="none" stroke="url(#gArc)" stroke-width="5" stroke-linecap="round" opacity=".55"/>`;
  for (let c = -50; c <= 50; c += 5) { const deg = c * 1.4, big = c % 25 === 0; const [x1, y1] = pt(deg, r - (big ? 22 : 12)), [x2, y2] = pt(deg, r - 4); g += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--muted)" stroke-width="${big ? 2.2 : 1.2}" stroke-linecap="round"/>`; if (big && c) { const [tx, ty] = pt(deg, r - 38); g += `<text x="${tx}" y="${ty + 4}" text-anchor="middle" font-size="12" fill="var(--muted)" font-family="var(--font-mono)">${c > 0 ? '+' : ''}${c}</text>`; } }
  const [zx, zy] = pt(-7, r + 2), [zx2, zy2] = pt(7, r + 2);
  g += `<path d="M${zx} ${zy} A${r + 2} ${r + 2} 0 0 1 ${zx2} ${zy2}" fill="none" stroke="var(--good)" stroke-width="10" stroke-linecap="round" id="gZone" opacity=".35"/>`;
  g += `<g id="gNeedle" style="transform-origin:${cx}px ${cy}px"><line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - r + 8}" stroke="var(--accent)" stroke-width="8" stroke-linecap="round" filter="url(#gGlow)" opacity=".55"/><line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - r + 8}" stroke="var(--ink)" stroke-width="3" stroke-linecap="round"/></g><circle cx="${cx}" cy="${cy}" r="9" fill="var(--ink)"/>`;
  $('gaugeSvg').innerHTML = g;
}
function renderStrings(active) {
  const t = TUNINGS[tun.idx];
  $('tStrings').innerHTML = t.notes.length ? t.notes.map((m, i) => `<div class="tstr${i === active ? ' on' : ''}"><b>${noteName(m)}</b><span>${noteOct(m)}</span></div>`).join('') : '<div class="small-muted">Any note. Pick a tuning to see each string.</div>';
}
async function openTuner() {
  if (audio.playing) audio.pause();
  $('tunerSheet').hidden = false; tunerOpen = true; buildGauge(); renderStrings(-1);
  $('refOut').textContent = `A ${tun.ref}`; $('tunerMsg').textContent = '';
  if (!inp.on) { $('tCents').textContent = 'Turning on the input…'; const ok = await inputOn(); if (!ok) { $('tCents').textContent = 'No input'; $('tunerMsg').textContent = 'Allow microphone access in Windows Settings, or plug in an instrument, then open the tuner again.'; return; } }
  $('tunerMsg').textContent = inp.monitorOn ? '' : `Listening to ${inp.label || 'your input'}.`;
  tun.hist = []; tunerLoop();
}
function closeTuner() { tunerOpen = false; cancelAnimationFrame(tunerRAF); $('tunerSheet').hidden = true; }
function tunerLoop() {
  if (!tunerOpen) return;
  const buf = readInput();
  if (buf) {
    const sr = audio.ctx().sampleRate, half = decimate2(buf, inp.dbuf), t = TUNINGS[tun.idx], bassy = t.notes.length && Math.min(...t.notes) < 36;
    const res = yinPitch(bassy ? half : half.subarray(half.length - 2048), sr / 2, bassy ? 28 : 55, 1400);
    const now = performance.now();
    if (res && res.conf > 0.75) {
      tun.hist.push(res.f); if (tun.hist.length > 5) tun.hist.shift();
      const f = [...tun.hist].sort((a, b) => a - b)[tun.hist.length >> 1];
      let m = 69 + 12 * Math.log2(f / tun.ref), target = Math.round(m), active = -1;
      if (t.notes.length) { let bd = 99; t.notes.forEach((n, i) => { const dd = Math.abs(m - n); if (dd < bd) { bd = dd; active = i; } }); if (bd < 3) target = t.notes[active]; else active = -1; }
      const cents = clamp((m - target) * 100, -50, 50);
      tun.needle += (cents - tun.needle) * 0.35; tun.lastSeen = now;
      $('gNeedle').style.transform = `rotate(${tun.needle * 1.4}deg)`;
      $('tNote').textContent = noteName(target); $('tOct').textContent = noteOct(target);
      const inTune = Math.abs(cents) < 4;
      $('tCents').textContent = inTune ? 'In tune' : `${cents > 0 ? '+' : ''}${Math.round(cents)} cents · ${cents > 0 ? 'tune down' : 'tune up'}`;
      $('tHz').textContent = `${f.toFixed(1)} Hz`;
      $('tunerSheet').classList.toggle('intune', inTune);
      renderStrings(active);
    } else if (now - tun.lastSeen > 900) {
      tun.hist = []; $('tunerSheet').classList.remove('intune'); $('tCents').textContent = 'Play a string'; $('tHz').textContent = '';
      tun.needle *= 0.9; $('gNeedle').style.transform = `rotate(${tun.needle * 1.4}deg)`;
    }
  }
  tunerRAF = requestAnimationFrame(tunerLoop);
}
$('tunerBtn').onclick = openTuner; $('tunerClose').onclick = closeTuner;
$('tunerSheet').addEventListener('mousedown', e => { if (e.target.id === 'tunerSheet') closeTuner(); });
$('tuning').onchange = e => { tun.idx = +e.target.value; pref.set('tunerIdx', tun.idx); renderStrings(-1); };
$('refDown').onclick = () => { tun.ref = Math.max(430, tun.ref - 1); pref.set('tunerRef', tun.ref); $('refOut').textContent = `A ${tun.ref}`; };
$('refUp').onclick = () => { tun.ref = Math.min(450, tun.ref + 1); pref.set('tunerRef', tun.ref); $('refOut').textContent = `A ${tun.ref}`; };

/* ================= karaoke ================= */
const kar = { melody: null, hop: 0.02, lo: 48, hi: 72, trail: [], hits: 0, total: 0, raf: 0, songId: null, user: null };
function hasVocals() { return audio.tracks.some(t => t.id === 'vocals'); }
async function enterKaraoke() {
  if (!S.song || !S.R) return;
  S.karaoke = true; $('karaokeBtn').setAttribute('aria-pressed', true);
  $('lower').classList.add('karaoke-on'); $('karaoke').hidden = false;
  $('kGuide').value = S.guide; paintRange($('kGuide')); $('kEcho').value = inp.echo; paintRange($('kEcho'));
  $('kLyrics').value = S.song.meta.lyrics || '';
  renderInputUI(); renderTempoUI();
  if (!hasVocals()) {
    $('kGate').hidden = false;
    $('kGate').innerHTML = `<div class="gate-card"><div class="stem-dots"><i style="--c:var(--st-vocals)"></i><i style="--c:var(--st-drums)"></i><i style="--c:var(--st-bass)"></i><i style="--c:var(--st-guitar)"></i><i style="--c:var(--st-piano)"></i><i style="--c:var(--st-other)"></i></div><h3>Karaoke needs the vocals taken out</h3><p>Split the song into instruments first. Song CSI then mutes the singer, follows the vocal melody and scores how close you sing.</p><button class="btn primary" id="kSplit">Split into Instruments</button></div>`;
    $('kSplit').onclick = () => startSplit();
  } else { $('kGate').hidden = true; audio.applyGains(); refreshMixState(); await ensureMelody(); }
  resizeK(); karaokeLoop();
}
function exitKaraoke() {
  S.karaoke = false; $('karaokeBtn').setAttribute('aria-pressed', false);
  $('lower').classList.remove('karaoke-on'); $('karaoke').hidden = true; cancelAnimationFrame(kar.raf);
  audio.applyGains(); refreshMixState(); updateNow(true);
}
async function ensureMelody() {
  if (kar.songId === S.song.id && kar.melody) return;
  kar.songId = S.song.id; kar.melody = null; kar.trail = []; kar.hits = kar.total = 0;
  const cached = S.song.meta.melody;
  if (cached && cached.v === 1) kar.melody = b64ToF32(cached.data);
  else {
    const voc = audio.tracks.find(t => t.id === 'vocals'); if (!voc) return;
    $('kOverlay').textContent = 'Reading the vocal melody…';
    const v16 = await renderMono([voc.buffer], 16000, S.mixBuffer.duration);
    kar.melody = await analyzeIn({ type: 'melody', vocals16: v16 }, (st, p) => { $('kOverlay').textContent = `Reading the vocal melody… ${Math.round(p * 100)}%`; });
    tl.saveMeta(S.song.id, { melody: { v: 1, hop: 0.02, data: f32ToB64(kar.melody) } }).catch(() => {});
  }
  const voiced = Array.from(kar.melody).filter(Boolean).sort((a, b) => a - b);
  if (voiced.length) { kar.lo = Math.floor(voiced[Math.floor(voiced.length * 0.03)]) - 3; kar.hi = Math.ceil(voiced[Math.floor(voiced.length * 0.97)]) + 3; if (kar.hi - kar.lo < 14) { const mid = (kar.hi + kar.lo) / 2; kar.lo = Math.floor(mid - 7); kar.hi = Math.ceil(mid + 7); } }
  $('kOverlay').textContent = '';
}
function resizeK() { const cv = $('kCanvas'), r = cv.parentElement.getBoundingClientRect(), dpr = devicePixelRatio || 1; cv.width = Math.max(10, r.width * dpr); cv.height = Math.max(10, r.height * dpr); cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px'; }
new ResizeObserver(() => { if (S.karaoke) resizeK(); }).observe($('karaoke'));
const semiShift = () => S.semis || 0;
function melodyAt(t) { if (!kar.melody) return 0; const i = Math.round(t / kar.hop); const m = kar.melody[i] || 0; return m ? m + semiShift() : 0; }
function karaokeLoop() {
  cancelAnimationFrame(kar.raf);
  if (!S.karaoke) return;
  const t = audio.now();
  // live pitch from the mic
  let user = null;
  const buf = readInput();
  if (buf) { const sr = audio.ctx().sampleRate, half = decimate2(buf, inp.dbuf); const res = yinPitch(half.subarray(half.length - 1536), sr / 2, 75, 1100); if (res && res.conf > 0.7) user = 69 + 12 * Math.log2(res.f / 440); }
  const target = melodyAt(t);
  if (user != null && target) user -= 12 * Math.round((user - target) / 12);   // fold to the singer's octave
  kar.user = user;
  if (audio.playing) {
    kar.trail.push({ t, m: user }); if (kar.trail.length > 900) kar.trail.splice(0, kar.trail.length - 900);
    if (target) { kar.total++; if (user != null && Math.abs(user - target) <= 1) kar.hits++; }
  }
  drawKaraoke(t, target, user);
  $('kTarget').textContent = target ? noteName(target) + noteOct(target) : '–';
  $('kYou').textContent = user != null ? noteName(user) + noteOct(user) : '–';
  const sc = kar.total > 40 ? Math.round(kar.hits / kar.total * 100) : null;
  $('kScore').textContent = sc == null ? '–' : sc + '%';
  $('kRing').style.strokeDasharray = `${sc || 0} 100`;
  if (!inp.on && !/^(Reading|Leyendo)/.test($('kOverlay').textContent)) $('kOverlay').textContent = hasVocals() ? 'Turn on the mic to see your pitch against the singer\'s.' : '';
  else if (inp.on && /^(Turn on|Activa)/.test($('kOverlay').textContent)) $('kOverlay').textContent = '';
  kar.raf = requestAnimationFrame(karaokeLoop);
}
function drawKaraoke(t, target, user) {
  const cv = $('kCanvas'), g = cv.getContext('2d'), dpr = devicePixelRatio || 1, W = cv.width / dpr, H = cv.height / dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const before = 2.5, after = 6, span = before + after, nowX = W * before / span;
  const lo = kar.lo + semiShift(), hi = kar.hi + semiShift(), padT = 18, padB = 18, lane = (H - padT - padB) / (hi - lo);
  const yOf = m => H - padB - (m - lo) * lane, xOf = tt => nowX + (tt - t) / span * W;
  const ink = cssVar('--ink'), muted = cssVar('--muted'), line = cssVar('--line'), voc = cssVar('--st-vocals'), acc = cssVar('--accent'), good = cssVar('--good');
  // note lanes
  g.font = '10px ' + cssVar('--font-mono');
  for (let m = Math.ceil(lo); m <= hi; m++) {
    const y = yOf(m), isC = ((m % 12) + 12) % 12 === 0;
    if (((m % 12) + 12) % 12 in { 1: 1, 3: 1, 6: 1, 8: 1, 10: 1 }) { g.globalAlpha = 0.16; g.fillStyle = '#ffffff'; g.fillRect(0, y - lane / 2, W, lane); g.globalAlpha = 1; }
    if (isC) { g.fillStyle = line; g.fillRect(0, y + lane / 2, W, 1); g.fillStyle = muted; g.fillText('C' + (m / 12 - 1), 6, y + lane / 2 - 3); }
  }
  if (!kar.melody) return;
  // original vocal melody
  const i0 = Math.max(0, Math.floor((t - before) / kar.hop)), i1 = Math.min(kar.melody.length - 1, Math.ceil((t + after) / kar.hop));
  g.lineCap = 'round'; g.lineJoin = 'round';
  const drawRun = (from, to, past) => {
    g.beginPath(); for (let i = from; i <= to; i++) { const x = xOf(i * kar.hop), y = yOf(kar.melody[i] + semiShift()); i === from ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.strokeStyle = voc; g.globalAlpha = past ? 0.35 : 0.95; g.lineWidth = Math.max(6, lane * 0.62); g.shadowColor = voc; g.shadowBlur = past ? 0 : 14; g.stroke(); g.shadowBlur = 0; g.globalAlpha = 1;
  };
  for (let i = i0; i <= i1;) {
    if (!kar.melody[i]) { i++; continue; }
    let j = i; while (j + 1 <= i1 && kar.melody[j + 1] && Math.abs(kar.melody[j + 1] - kar.melody[j]) < 0.9) j++;
    const split = Math.min(j, Math.max(i, Math.floor(t / kar.hop)));
    if (split > i) drawRun(i, split, true);
    if (j > split || j === i) drawRun(split, j, false);
    i = j + 1;
  }
  // your pitch trail
  g.lineWidth = 3.2; g.strokeStyle = acc; g.shadowColor = acc; g.shadowBlur = 10; g.beginPath(); let pen = false;
  for (const p of kar.trail) { if (p.t < t - before || p.t > t + 0.05) { pen = false; continue; } if (p.m == null) { pen = false; continue; } const x = xOf(p.t), y = yOf(p.m); if (!pen) { g.moveTo(x, y); pen = true; } else g.lineTo(x, y); }
  g.stroke(); g.shadowBlur = 0;
  // now line
  const grad = g.createLinearGradient(0, 0, 0, H); grad.addColorStop(0, 'transparent'); grad.addColorStop(0.5, acc); grad.addColorStop(1, 'transparent');
  g.fillStyle = grad; g.globalAlpha = 0.7; g.fillRect(nowX - 1, 0, 2, H); g.globalAlpha = 1;
  if (user != null) {
    const onPitch = target && Math.abs(user - target) <= 1, y = yOf(user);
    g.fillStyle = onPitch ? good : acc; g.shadowColor = g.fillStyle; g.shadowBlur = onPitch ? 26 : 12;
    g.beginPath(); g.arc(nowX, y, onPitch ? 9 : 7, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
  }
}
$('karaokeBtn').onclick = () => S.karaoke ? exitKaraoke() : enterKaraoke();
$('kGuide').oninput = e => { S.guide = +e.target.value; paintRange(e.target); audio.applyGains(); persist(); };
$('kEcho').oninput = e => setEcho(+e.target.value);
$('kMic').onclick = async () => { if (inp.on) { inputOff(); return; } if (await inputOn()) { setMonitor(true); toast('Mic on. Use headphones so the speakers don\'t feed back.', 3600); } };
$('kKeyDown').onclick = () => $('keyDown').click(); $('kKeyUp').onclick = () => $('keyUp').click();
let lyrT = null;
$('kLyrics').oninput = e => { clearTimeout(lyrT); const v = e.target.value; lyrT = setTimeout(() => { if (S.song) { S.song.meta.lyrics = v; tl.saveMeta(S.song.id, { lyrics: v }); } }, 500); };

/* ================= hooks from app.js and the menu ================= */
window.extras = {
  onPlay() {},
  onPause() {},
  onSongChange() { if (rec.on) recStop(); kar.melody = null; kar.songId = null; if (S.karaoke) exitKaraoke(); },
  afterSplit() { if (S.karaoke) enterKaraoke(); },
};
tl.onMenu(cmd => {
  if (cmd === 'tuner') tunerOpen ? closeTuner() : openTuner();
  else if (cmd === 'karaoke') S.karaoke ? exitKaraoke() : enterKaraoke();
  else if (cmd === 'record') toggleRec();
  else if (cmd === 'input') openInputPop();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (tunerOpen) closeTuner(); if (!$('inputPop').hidden) $('inputPop').hidden = true; } });
for (const id of ['inGain', 'inEcho', 'kGuide', 'kEcho']) paintRange($(id));
renderInputUI(); renderRec();
