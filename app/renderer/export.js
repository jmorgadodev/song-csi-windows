// Song CSI: the theme switch and audio export (the mix you hear, or each track as its own WAV file).
// Made by witheringtodeath_.
'use strict';

/* ================= theme ================= */
const THEME_NAMES = { normal: 'Normal', light: 'Light', neon: 'Neon' };
function setTheme(t) {
  if (!THEME_NAMES[t]) t = 'normal';
  document.documentElement.setAttribute('data-theme', t); pref.set('theme', t);
  document.querySelectorAll('#themeSeg button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.theme === t)));
  tl.setTheme(t).catch(() => {});
  document.dispatchEvent(new Event('themechange'));
}
$('themeSeg').addEventListener('click', e => { const b = e.target.closest('button[data-theme]'); if (b) setTheme(b.dataset.theme); });
$('themeSeg').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; e.preventDefault(); e.stopPropagation();
  const ids = Object.keys(THEME_NAMES), i = ids.indexOf(document.documentElement.getAttribute('data-theme'));
  setTheme(ids[(i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]); $('themeSeg').querySelector('[aria-checked="true"]').focus();
});
tl.onMenu(cmd => { if (typeof cmd === 'string' && cmd.startsWith('theme:')) setTheme(cmd.slice(6)); });
setTheme(document.documentElement.getAttribute('data-theme') || 'normal');

/* ================= WAV files ================= */
// 16-bit is dithered (TPDF), 24-bit is plain PCM, 32-bit is IEEE float. A LIST/INFO chunk names the track and the app.
function wavFile(buf, bits, title) {
  const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate, float = bits === 32, bps = bits / 8, dataLen = n * ch * bps;
  const enc = new TextEncoder(), info = [['INAM', title], ['ISFT', 'Song CSI by witheringtodeath_']].map(([id, v]) => ({ id, b: enc.encode(String(v) + '\0') }));
  const infoLen = 4 + info.reduce((a, x) => a + 8 + x.b.length + (x.b.length & 1), 0);
  const fmtLen = float ? 18 : 16, head = 12 + 8 + fmtLen + (float ? 12 : 0) + 8;
  const total = head + dataLen + (dataLen & 1) + 8 + infoLen;
  const out = new ArrayBuffer(total), v = new DataView(out), u8 = new Uint8Array(out);
  const w4 = (o, s) => { for (let i = 0; i < 4; i++) u8[o + i] = s.charCodeAt(i); };
  let o = 0;
  w4(0, 'RIFF'); v.setUint32(4, total - 8, true); w4(8, 'WAVE'); o = 12;
  w4(o, 'fmt '); v.setUint32(o + 4, fmtLen, true); v.setUint16(o + 8, float ? 3 : 1, true); v.setUint16(o + 10, ch, true);
  v.setUint32(o + 12, sr, true); v.setUint32(o + 16, sr * ch * bps, true); v.setUint16(o + 20, ch * bps, true); v.setUint16(o + 22, bits, true);
  if (float) v.setUint16(o + 24, 0, true);
  o += 8 + fmtLen;
  if (float) { w4(o, 'fact'); v.setUint32(o + 4, 4, true); v.setUint32(o + 8, n, true); o += 12; }
  w4(o, 'data'); v.setUint32(o + 4, dataLen, true); o += 8;
  const chans = []; for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
  if (float) { for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { v.setFloat32(o, chans[c][i], true); o += 4; } }
  else if (bits === 16) {
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      let q = Math.round(chans[c][i] * 32767 + Math.random() - Math.random());
      q = q > 32767 ? 32767 : q < -32768 ? -32768 : q; v.setInt16(o, q, true); o += 2;
    }
  } else {
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      let q = Math.round(chans[c][i] * 8388607); q = q > 8388607 ? 8388607 : q < -8388608 ? -8388608 : q; if (q < 0) q += 16777216;
      u8[o] = q & 255; u8[o + 1] = (q >> 8) & 255; u8[o + 2] = (q >> 16) & 255; o += 3;
    }
  }
  if (dataLen & 1) o++;
  w4(o, 'LIST'); v.setUint32(o + 4, infoLen, true); w4(o + 8, 'INFO'); o += 12;
  for (const x of info) { w4(o, x.id); v.setUint32(o + 4, x.b.length, true); u8.set(x.b, o + 8); o += 8 + x.b.length + (x.b.length & 1); }
  return out;
}

/* ================= export sheet ================= */
const ex = { kind: 'mix', bits: pref.get('exBits', 16), fx: true, loop: false, sel: new Set(), busy: false, cancel: false };
const isSplit = () => audio.tracks.length > 1 && audio.tracks[0].id !== 'mix';
const fxOn = () => S.speed !== 1 || S.semis !== 0;
const fxReady = () => fxOn() && (audio.k !== 1 || audio.pf !== 1) && audio.tracks.every(t => t.pbuf);
const hasLoop = () => S.loop.b - S.loop.a > 0.1;
function fxLabel() { return `${Math.round(S.speed * 100)}%${S.semis ? `, key ${S.semis > 0 ? '+' : ''}${S.semis}` : ''}`; }
function loopLabel() {
  const L = S.loop;
  if (S.bars.length) { const a = barAt(L.a + 0.01) + 1, b = barAt(L.b - 0.05) + 1; return a === b ? `bar ${a}` : `bars ${a} to ${b}`; }
  return `${fmt(L.a)} to ${fmt(L.b)}`;
}
function mixName() {
  const on = audio.tracks.filter(t => audio.gainOf(t) > 0.0005), off = audio.tracks.filter(t => audio.gainOf(t) <= 0.0005);
  if (!isSplit() || !off.length) return 'Mix';
  if (on.length <= 2 || audio.tracks.some(t => t.solo)) return 'Only ' + on.map(t => t.name).join(' and ');
  return 'Mix without ' + off.map(t => t.name).join(' and ');
}
function suffix() {
  const parts = [];
  if (ex.fx && fxOn()) parts.push(fxLabel().replace(', key', ' key'));
  if (ex.loop && hasLoop()) parts.push(loopLabel());
  return parts.length ? ` (${parts.join(', ')})` : '';
}
function outSeconds() { const len = ex.loop && hasLoop() ? S.loop.b - S.loop.a : audio.duration(); return ex.fx && fxOn() ? len / S.speed : len; }
function sizeText(files) {
  const sr = audio.tracks[0]?.buffer.sampleRate || 44100, mb = outSeconds() * sr * 2 * (ex.bits / 8) * files / 1048576;
  return `${files > 1 ? files + ' files, ' : ''}about ${mb >= 1000 ? (mb / 1024).toFixed(1) + ' GB' : Math.max(1, Math.round(mb)) + ' MB'}`;
}
function renderExport() {
  const split = isSplit();
  if (!split) ex.kind = 'mix';
  document.querySelectorAll('.ex-kind button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.kind === ex.kind)); b.disabled = b.dataset.kind === 'tracks' && !split; b.title = b.disabled ? 'Split the song into instruments first' : ''; });
  document.querySelectorAll('#exBits button').forEach(b => { b.setAttribute('aria-pressed', String(+b.dataset.bits === ex.bits)); b.disabled = false; });
  $('exLoop').disabled = false;
  const audible = audio.tracks.filter(t => audio.gainOf(t) > 0.0005);
  if (ex.kind === 'mix') {
    $('exDesc').textContent = split ? 'One file with exactly what you hear: the mutes, solos and volumes from the mixer.' : 'The whole song as one file. Split it into instruments to export each one on its own.';
    $('exTracks').innerHTML = split ? audio.tracks.map(t => { const on = audio.gainOf(t) > 0.0005; return `<span class="ex-chip${on ? '' : ' off'}" style="--c:${stemColor(t.id)}"><i></i>${esc(t.name)}${on ? '' : ' <em>muted</em>'}</span>`; }).join('') : '';
  } else {
    $('exDesc').textContent = 'Each track as its own file at its original level, in a new folder. Line them up at zero in any audio app and they play back the song.';
    $('exTracks').innerHTML = audio.tracks.map(t => `<label class="ex-row" style="--c:${stemColor(t.id)}"><input type="checkbox" data-id="${t.id}"${ex.sel.has(t.id) ? ' checked' : ''}><i></i><span>${esc(t.name)}</span><em>${esc(trackTitle(t) !== t.name ? trackTitle(t).split(': ')[1] : '')}</em></label>`).join('')
      + `<div class="ex-all"><button class="linkish" id="exAll">Select all</button><button class="linkish" id="exNone">Select none</button></div>`;
    $('exAll').onclick = () => { ex.sel = new Set(audio.tracks.map(t => t.id)); renderExport(); };
    $('exNone').onclick = () => { ex.sel = new Set(); renderExport(); };
  }
  $('exFxRow').hidden = !fxOn();
  $('exFx').checked = ex.fx; $('exFx').disabled = !fxReady();
  $('exFxText').textContent = fxReady() ? `Keep the speed and key change (${fxLabel()})` : `Keep the speed and key change (${fxLabel()}, still preparing…)`;
  $('exLoopRow').hidden = !hasLoop(); $('exLoop').checked = ex.loop;
  $('exLoopText').textContent = hasLoop() ? `Only the looped part (${loopLabel()})` : '';
  const files = ex.kind === 'mix' ? 1 : ex.sel.size;
  $('exSize').textContent = files ? sizeText(files) : '';
  const nothing = ex.kind === 'mix' ? !audible.length : !files;
  $('exGo').disabled = ex.busy || nothing;
  $('exGo').textContent = ex.kind === 'mix' ? (nothing ? 'Everything is muted' : 'Export Mix…') : files ? `Export ${files} Track${files === 1 ? '' : 's'}…` : 'Choose a track';
  $('exCancel').textContent = ex.busy ? 'Stop' : 'Cancel';
  document.querySelectorAll('#exportSheet input, .ex-kind button, #exBits button').forEach(el => { if (ex.busy) el.disabled = true; });
}
function openExport(kind, only) {
  if (!S.song || !audio.tracks.length || S.loading) return;
  if (ex.busy) { $('exportSheet').hidden = false; return; }
  ex.kind = kind || (isSplit() ? ex.kind : 'mix');
  ex.sel = new Set(only && only !== 'mix' ? [only] : audio.tracks.map(t => t.id));
  ex.loop = false; ex.fx = true; ex.cancel = false;
  $('exProg').hidden = true; renderExport(); $('exportSheet').hidden = false;
  setTimeout(() => $('exGo').focus(), 30);
}
function closeExport() { if (ex.busy) { ex.cancel = true; return; } $('exportSheet').hidden = true; }
async function renderPart(tracks, gains) {
  const processed = ex.fx && fxReady(), k = processed ? audio.k : 1, pf = processed ? audio.pf : 1, sr = tracks[0].buffer.sampleRate;
  const a = ex.loop && hasLoop() ? S.loop.a : 0, b = ex.loop && hasLoop() ? S.loop.b : audio.duration();
  const off = new OfflineAudioContext(2, Math.max(1, Math.ceil((b - a) * k / pf * sr)), sr);
  tracks.forEach((t, i) => {
    if (!gains[i]) return;
    const s = off.createBufferSource(), g = off.createGain(); s.buffer = processed ? t.pbuf : t.buffer; s.playbackRate.value = pf; g.gain.value = gains[i];
    s.connect(g); g.connect(off.destination); s.start(0, Math.min(a * k, s.buffer.duration), (b - a) * k);
  });
  return off.startRendering();
}
function peakOf(buf) { let p = 0; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const x = d[i] < 0 ? -d[i] : d[i]; if (x > p) p = x; } } return p; }
function exProgress(p, msg) { $('exProg').hidden = false; $('exBar').style.width = Math.max(2, Math.round(p * 100)) + '%'; $('exMsg').textContent = msg; }
const yieldUI = () => new Promise(r => setTimeout(r, 0));
async function runExport() {
  if (ex.busy) return;
  const song = S.song, name = song.name, sfx = suffix();
  ex.busy = true; ex.cancel = false; renderExport();
  let target = null;
  try {
    if (ex.kind === 'mix') {
      const label = mixName();
      target = await tl.exportTarget('file', `${name} - ${label}${sfx}`); if (!target) return;
      exProgress(0.1, 'Mixing…'); await yieldUI();
      const buf = await renderPart(audio.tracks, audio.tracks.map(t => audio.gainOf(t)));
      let note = '';
      if (ex.bits !== 32) { const pk = peakOf(buf); if (pk > 0.999) { const g = 0.985 / pk; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= g; } note = ` Turned down ${(-20 * Math.log10(g)).toFixed(1)} dB so it doesn't clip.`; } }
      exProgress(0.75, 'Writing the file…'); await yieldUI();
      await tl.exportWrite(target.token, '', wavFile(buf, ex.bits, `${name} - ${label}`));
      exProgress(1, 'Done'); await tl.exportDone(target.token, true); target = null;
      toast(`Exported “${label}${sfx}”.${note}`, note ? 4200 : 2600);
    } else {
      const list = audio.tracks.filter(t => ex.sel.has(t.id));
      target = await tl.exportTarget('folder', `${name} - tracks${sfx}`); if (!target) return;
      let clipped = 0;
      for (let i = 0; i < list.length; i++) {
        if (ex.cancel) break;
        const t = list[i];
        exProgress((i + 0.1) / list.length, `Exporting ${t.name} (${i + 1} of ${list.length})…`); await yieldUI();
        const buf = await renderPart([t], [1]);
        if (ex.bits !== 32 && peakOf(buf) > 1) clipped++;
        exProgress((i + 0.6) / list.length, `Writing ${t.name} (${i + 1} of ${list.length})…`); await yieldUI();
        await tl.exportWrite(target.token, `${name} - ${t.name}${sfx}.wav`, wavFile(buf, ex.bits, `${name} - ${t.name}`));
      }
      const stopped = ex.cancel;
      exProgress(1, stopped ? 'Stopped' : 'Done'); await tl.exportDone(target.token, true); const folder = target.label; target = null;
      toast(stopped ? `Stopped. The tracks written so far are in “${folder}”.` : `Exported ${list.length} track${list.length === 1 ? '' : 's'} to “${folder}”.${clipped ? ' Some peaks went over full scale; 32-bit float keeps them.' : ''}`, 4200);
    }
    $('exportSheet').hidden = true;
  } catch (e) {
    console.error(e); exProgress(0, 'The export stopped: ' + (e.message || e));
    if (target) tl.exportDone(target.token, false).catch(() => {});
  } finally { ex.busy = false; ex.cancel = false; renderExport(); }
}
document.querySelector('.ex-kind').addEventListener('click', e => { const b = e.target.closest('button[data-kind]'); if (!b || b.disabled) return; ex.kind = b.dataset.kind; renderExport(); });
$('exBits').addEventListener('click', e => { const b = e.target.closest('button[data-bits]'); if (!b) return; ex.bits = +b.dataset.bits; pref.set('exBits', ex.bits); renderExport(); });
$('exTracks').addEventListener('change', e => { const c = e.target.closest('input[data-id]'); if (!c) return; c.checked ? ex.sel.add(c.dataset.id) : ex.sel.delete(c.dataset.id); renderExport(); });
$('exFx').onchange = e => { ex.fx = e.target.checked; renderExport(); };
$('exLoop').onchange = e => { ex.loop = e.target.checked; renderExport(); };
$('exGo').onclick = runExport;
$('exCancel').onclick = closeExport; $('exClose').onclick = closeExport;
$('exportSheet').addEventListener('mousedown', e => { if (e.target.id === 'exportSheet' && !ex.busy) closeExport(); });
document.addEventListener('keydown', e => { if ($('exportSheet').hidden) return; if (e.key === 'Escape') { e.preventDefault(); closeExport(); } }, true);
$('exportBtn').onclick = () => openExport();
window.exporter = { open: openExport, wavFile };
