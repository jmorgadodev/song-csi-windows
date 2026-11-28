// Music theory, chord decoding and chart rendering. Reads the shared app state `S` (defined in app.js).
'use strict';
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const QUAL = [
  { suf: '', iv: [0, 4, 7] },      // 0 maj
  { suf: 'm', iv: [0, 3, 7] },     // 1 min
  { suf: '7', iv: [0, 4, 7, 10] }, // 2 dom7
  { suf: 'm7', iv: [0, 3, 7, 10] },// 3 min7
  { suf: 'dim', iv: [0, 3, 6] },   // 4
  { suf: 'aug', iv: [0, 4, 8] },   // 5
  { suf: 'm6', iv: [0, 3, 7, 9] }, // 6
  { suf: '6', iv: [0, 4, 7, 9] },  // 7
  { suf: 'maj7', iv: [0, 4, 7, 11] },   // 8
  { suf: 'm(maj7)', iv: [0, 3, 7, 11] },// 9
  { suf: 'dim7', iv: [0, 3, 6, 9] },    // 10
  { suf: 'm7♭5', iv: [0, 3, 6, 10] },   // 11
  { suf: 'sus2', iv: [0, 2, 7] },  // 12
  { suf: 'sus4', iv: [0, 5, 7] },  // 13
];
const BASIC_QUALS = 4;
// Guitar shapes, low E to high e. 'x' = muted.
const SHAPES = {
  0: ['x32010', 'x46664', 'xx0232', 'x68886', '022100', '133211', '244322', '320003', '466544', 'x02220', 'x13331', 'x24442'],
  1: ['x35543', 'x46654', 'xx0231', 'x68876', '022000', '133111', '244222', '355333', '466444', 'x02210', 'x13321', 'x24432'],
  2: ['x32310', 'x46464', 'xx0212', 'x68686', '020100', '131211', '242322', '320001', '464544', 'x02020', 'x13131', 'x21202'],
  3: ['x35343', 'x46454', 'xx0211', 'x68676', '022030', '131111', '242222', '353333', '464444', 'x02010', 'x13121', 'x20202'],
};
const INSTR = {
  guitar: { strings: ['E', 'A', 'D', 'G', 'B', 'e'], capo: true, label: 'Guitar 1' },
  lead: { strings: ['E', 'A', 'D', 'G', 'B', 'e'], capo: false, label: 'Guitar 2' },
  bass: { strings: ['E', 'A', 'D', 'G'], capo: false, label: 'Bass' },
  piano: { strings: null, capo: false, label: 'Piano' },
  drums: { strings: null, capo: false, label: 'Drums' },
};
const DROWS = [['HH', 'x'], ['SD', 'o'], ['BD', 'o']];

const fmt = t => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + String(s).padStart(2, '0'); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function powerShape(pc) { const e = (pc - 4 + 12) % 12, a = (pc - 9 + 12) % 12; return e <= 4 ? [e, e + 2, e + 2, -1, -1, -1] : [-1, a, a + 2, a + 2, -1, -1]; }
function parseShape(s) { return s.split('').map(ch => ch === 'x' ? -1 : +ch); }
// Full six-string voicing for the extended chord qualities (dim, sus, 6, maj7, ...).
function chordShape(r, q) {
  const key = r + ':' + q; if (CHS.has(key)) return CHS.get(key);
  const tones = new Set(QUAL[q].iv.map(iv => (r + iv) % 12)), open = [4, 9, 2, 7, 11, 4], found = [];
  const rec = (s, base, acc) => {
    if (s === 6) {
      const pcs = acc.map((f, i) => (open[i] + f) % 12);
      if (new Set(pcs).size < 3) return;
      const lo = Math.min(...acc), hi = Math.max(...acc); if (hi - lo > 4) return;
      const cost = lo * 0.16 + (hi - lo) * 0.4 + (pcs.includes(r % 12) ? 0 : 0.35) + (acc.every(f => f === 0) ? 0.4 : 0);
      found.push({ fr: acc.slice(), cost }); return;
    }
    for (let f = base; f <= base + 4 && f <= 22; f++) if (tones.has((open[s] + f) % 12)) { acc.push(f); rec(s + 1, base, acc); acc.pop(); }
  };
  for (let base = 0; base <= 12; base++) rec(0, base, []);
  found.sort((a, b) => a.cost - b.cost);
  const res = found.length ? found[0].fr : SHAPES[0][r]; CHS.set(key, res); return res;
}
function bassShape(pc, q = 0) { const e = (pc - 4 + 12) % 12, a = (pc - 9 + 12) % 12; return e <= 4 ? [e, e + 2, -1, -1] : [-1, a, a + 2, -1]; }
const TRI = new Map(), CHS = new Map();
function triadShape(r, q) {
  const key = r + ':' + q; if (TRI.has(key)) return TRI.get(key);
  const tones = new Set(QUAL[q].iv.slice(0, 3).map(iv => (r + iv) % 12)), open = [7, 11, 4];
  let best = null;
  for (let a = 1; a <= 15; a++) for (let b = 1; b <= 15; b++) for (let c = 1; c <= 15; c++) {
    const fr = [a, b, c], pcs = fr.map((f, i) => (open[i] + f) % 12);
    if (!pcs.every(x => tones.has(x)) || new Set(pcs).size < 3) continue;
    const span = Math.max(a, b, c) - Math.min(a, b, c); if (span > 3) continue;
    const cost = Math.abs((a + b + c) / 3 - 7) + span * 0.6;
    if (!best || cost < best.cost) best = { fr, cost };
  }
  const out = best ? [-1, -1, -1, ...best.fr] : null; TRI.set(key, out); return out;
}

/* ---------- naming ---------- */
function useFlats() { const R = S.R; const tm = (((R.key.mode === 'major' ? R.key.tonic : (R.key.tonic + 3) % 12) + T()) % 12 + 12) % 12; return ![7, 2, 9, 4, 11, 6].includes(tm); }
// what you hear: the chart transposition plus any audio key shift
const T = () => (S.transpose || 0) + (S.semis || 0);
const isPower = () => S.voicing === 'power' && S.inst === 'guitar';
const effCapo = () => INSTR[S.inst].capo ? S.capo : 0;
function chordName(l, shift = 0) {
  if (!l || l.r < 0) return 'N.C.';
  const names = useFlats() ? FLAT : SHARP; const r = ((l.r + T() - shift) % 12 + 12) % 12;
  return names[r] + (isPower() ? '5' : QUAL[l.q].suf);
}
function chordNotes(l) { if (!l || l.r < 0) return []; const names = useFlats() ? FLAT : SHARP, r = ((l.r + T()) % 12 + 12) % 12; return QUAL[l.q].iv.map(iv => names[(r + iv) % 12]); }
function shapeFor(l, capo = effCapo()) {
  if (!l || l.r < 0 || S.inst === 'piano' || S.inst === 'drums') return null;
  const r = ((l.r + T() - capo) % 12 + 12) % 12;
  if (S.inst === 'lead') return triadShape(r, l.q);
  if (S.inst === 'bass') return bassShape(r);
  return isPower() ? powerShape(r) : (l.q >= BASIC_QUALS ? chordShape(r, l.q) : parseShape(SHAPES[l.q][r]));
}
const shapeStr = s => s ? s.map(f => f < 0 ? 'x' : f).join(s.some(f => f > 9) ? ' ' : '') : '';
const shapeText = l => S.inst === 'drums' ? '' : S.inst === 'piano' ? chordNotes(l).join(' ') : S.inst === 'bass' ? 'root ' + (chordNotes(l)[0] || '') : shapeStr(shapeFor(l));
function keyName() { const R = S.R, t = ((R.key.tonic + T()) % 12 + 12) % 12; return (useFlats() ? FLAT : SHARP)[t] + ' ' + R.key.mode; }
function soloScale() {
  const R = S.R, t = ((R.key.tonic + T()) % 12 + 12) % 12, names = useFlats() ? FLAT : SHARP;
  return { tonic: t, pcs: (R.key.mode === 'minor' ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]).map(i => (t + i) % 12), name: names[t] + (R.key.mode === 'minor' ? ' minor pentatonic' : ' major pentatonic') };
}

/* ---------- drawings ---------- */
function diagram(shape, size = 1) {
  if (!shape) return '';
  const ns = shape.length, bass = S.inst === 'bass';
  const fr = shape.filter(f => f > 0), mn = fr.length ? Math.min(...fr) : 1, mxF = fr.length ? Math.max(...fr) : 1;
  const base = mxF <= 4 ? 1 : mn;
  const x0 = 20, y0 = 22, sx = 13, sy = 18, W = x0 + (ns - 1) * sx + 14, H = 124;
  let g = `<svg width="${W * size}" height="${H * size}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chord shape ${shapeStr(shape)}">`;
  for (let i = 0; i < ns; i++) g += `<line x1="${x0 + i * sx}" y1="${y0}" x2="${x0 + i * sx}" y2="${y0 + 5 * sy}" stroke="var(--muted)" stroke-width="1"/>`;
  for (let j = 0; j <= 5; j++) g += `<line x1="${x0}" y1="${y0 + j * sy}" x2="${x0 + (ns - 1) * sx}" y2="${y0 + j * sy}" stroke="var(--muted)" stroke-width="${j === 0 && base === 1 ? 4 : 1}"/>`;
  if (base > 1) g += `<text x="${x0 - 6}" y="${y0 + sy * 0.5 + 4}" font-size="11" text-anchor="end" fill="var(--ink)" font-family="var(--font-mono)">${base}</text>`;
  let barre = null; const rootIdx = shape.findIndex(f => f >= 0);
  if (mn > 0 && !bass) { const idx = shape.map((f, i) => f === mn ? i : -1).filter(i => i >= 0); if (idx.length >= 2) { const a = idx[0], b = idx[idx.length - 1]; let ok = true; for (let i = a; i <= b; i++) if (shape[i] < mn) ok = false; if (ok && b - a >= 2) barre = { a, b, f: mn }; } }
  if (barre) g += `<rect x="${x0 + barre.a * sx - 5.5}" y="${y0 + (barre.f - base + 0.5) * sy - 5.5}" width="${(barre.b - barre.a) * sx + 11}" height="11" rx="5.5" fill="var(--accent)"/>`;
  shape.forEach((f, i) => {
    const cx = x0 + i * sx;
    if (f < 0) g += `<text x="${cx}" y="${y0 - 7}" font-size="10" text-anchor="middle" fill="var(--muted)">×</text>`;
    else if (bass && i !== rootIdx) g += f === 0 ? `<circle cx="${cx}" cy="${y0 - 10}" r="3.5" fill="none" stroke="var(--accent)" stroke-width="1.5"/>` : `<circle cx="${cx}" cy="${y0 + (f - base + 0.5) * sy}" r="5" fill="var(--panel)" stroke="var(--accent)" stroke-width="1.8"/>`;
    else if (f === 0) g += `<circle cx="${cx}" cy="${y0 - 10}" r="3.5" fill="${bass ? 'var(--accent)' : 'none'}" stroke="${bass ? 'var(--accent)' : 'var(--muted)'}" stroke-width="1.2"/>`;
    else if (!(barre && f === barre.f && i >= barre.a && i <= barre.b)) g += `<circle cx="${cx}" cy="${y0 + (f - base + 0.5) * sy}" r="5.5" fill="var(--accent)"/>`;
  });
  return g + '</svg>';
}
function keyboard(l, size = 1) {
  if (!l || l.r < 0) return '';
  const r = ((l.r + T()) % 12 + 12) % 12, on = new Set(QUAL[l.q].iv.map(iv => r + iv));
  const whites = [0, 2, 4, 5, 7, 9, 11], blacks = [1, 3, 6, 8, 10], kw = 10, W = 14 * kw + 2, H = 64;
  let g = `<svg width="${W * size}" height="${(H + 4) * size}" viewBox="0 0 ${W} ${H + 4}" role="img" aria-label="Piano keys ${chordNotes(l).join(' ')}">`;
  for (let o = 0; o < 2; o++) whites.forEach((pc, i) => { const p = o * 12 + pc, x = 1 + (o * 7 + i) * kw; g += `<rect x="${x}" y="1" width="${kw}" height="${H}" rx="2" fill="${on.has(p) ? 'var(--accent)' : 'var(--ink)'}" fill-opacity="${on.has(p) ? 1 : 0.92}" stroke="var(--bg)" stroke-width="1"/>`; });
  const bx = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
  for (let o = 0; o < 2; o++) blacks.forEach(pc => { const p = o * 12 + pc, x = 1 + (o * 7 + bx[pc]) * kw - 3.5; g += `<rect x="${x}" y="1" width="7" height="${H * 0.6}" rx="1.5" fill="${on.has(p) ? 'var(--accent)' : 'var(--bg)'}"/>`; });
  return g + '</svg>';
}
function visual(l, size = 1) { if (S.inst === 'drums' || !l || l.r < 0) return ''; return S.inst === 'piano' ? keyboard(l, size) : diagram(shapeFor(l), size); }
function scaleBoard() {
  const sc = soloScale(), open = [4, 9, 2, 7, 11, 4], fw = 26, sh = 15, x0 = 24, y0 = 10, W = x0 + 13 * fw, H = y0 + 5 * sh + 24;
  let g = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${sc.name} on the fretboard">`;
  for (let f = 0; f <= 13; f++) g += `<line x1="${x0 + f * fw}" y1="${y0}" x2="${x0 + f * fw}" y2="${y0 + 5 * sh}" stroke="var(--muted)" stroke-width="${f === 1 ? 3 : 0.8}"/>`;
  for (let s = 0; s < 6; s++) g += `<line x1="${x0}" y1="${y0 + s * sh}" x2="${x0 + 13 * fw}" y2="${y0 + s * sh}" stroke="var(--muted)" stroke-width="0.8"/><text x="${x0 - 8}" y="${y0 + s * sh + 4}" font-size="10" text-anchor="end" fill="var(--muted)">${'eBGDAE'[s]}</text>`;
  [3, 5, 7, 9, 12].forEach(f => g += `<text x="${x0 + (f + 0.5) * fw}" y="${y0 + 5 * sh + 16}" font-size="10" text-anchor="middle" fill="var(--muted)">${f}</text>`);
  for (let s = 0; s < 6; s++) for (let f = 0; f <= 12; f++) {
    const pc = (open[5 - s] + f) % 12; if (!sc.pcs.includes(pc)) continue;
    const cx = x0 + (f + 0.5) * fw, cy = y0 + s * sh, root = pc === sc.tonic;
    g += `<circle cx="${cx}" cy="${cy}" r="5.4" fill="${root ? 'var(--accent)' : 'var(--panel)'}" stroke="var(--accent)" stroke-width="1.6"/>`;
  }
  return g + '</svg>';
}

/* ---------- chord decoding (Viterbi over beat-synchronous chroma) ---------- */
function decode(R, opt) {
  const nb = R.beats.length;
  const full = !!(R.clabels === 169 && R.cprob && R.cprob.length === nb * 169);
  const QS = full ? QUAL : QUAL.slice(0, BASIC_QUALS);
  const nq = QS.length, nl = 12 * nq + 1;
  const labels = []; for (let r = 0; r < 12; r++) for (let q = 0; q < nq; q++) labels.push({ r, q }); labels.push({ r: -1, q: -1 });
  const tmpl = labels.map(l => { if (l.r < 0) return null; const t = new Array(12).fill(0); QS[l.q].iv.forEach((iv, i) => { t[(l.r + iv) % 12] = i === 0 ? 1.15 : 1; }); const nrm = Math.hypot(...t) || 1; return t.map(v => v / nrm); });
  const tonicMaj = R.key.mode === 'major' ? R.key.tonic : (R.key.tonic + 3) % 12;
  const dia = new Map([[0, 'M'], [2, 'm'], [4, 'm'], [5, 'M'], [7, 'M'], [9, 'm']]);
  const minorQ = q => q === 1 || q === 3 || q === 6 || q === 9 || q === 10 || q === 11;
  const bonus = labels.map(l => {
    if (l.r < 0) return 0;
    const deg = (l.r - tonicMaj + 12) % 12, minor = minorQ(l.q), d = dia.get(deg);
    let b = 0;
    if (d && ((d === 'm') === minor)) b = 0.045;
    else if (deg === 10 && !minor) b = 0.02;
    if (l.q >= 2 && l.q <= 3) b -= 0.02;
    if (full && !opt.sevenths && l.q >= 4) b -= 0.16;
    return b;
  });
  const pen = (full ? 0.055 : 0.04) * opt.smooth + 0.02, bassW = R.fromStems ? 0.18 : 0.12;
  const stride = R.cprob ? Math.round(R.cprob.length / nb) : 0;
  let D = new Float64Array(nl), ND = new Float64Array(nl);
  const BP = new Int16Array(nb * nl), em = new Float64Array(nl);
  for (let bi = 0; bi < nb; bi++) {
    if (R.cprob) {
      const p = R.cprob.subarray(bi * stride, bi * stride + stride);
      for (let l = 0; l < nl; l++) {
        const L = labels[l];
        if (L.r < 0) em[l] = p[stride - 1];
        else if (full) em[l] = p[L.r * 14 + L.q];
        else em[l] = opt.sevenths ? p[L.r * 4 + L.q] : L.q === 0 ? p[L.r * 4] + p[L.r * 4 + 2] : p[L.r * 4 + 1] + p[L.r * 4 + 3];
      }
    } else {
      const c = R.chroma.subarray(bi * 12, bi * 12 + 12), b = R.bass.subarray(bi * 12, bi * 12 + 12), e = R.energy[bi];
      let m = 0; for (let j = 0; j < 12; j++) m += c[j]; m /= 12;
      const cc = new Array(12); let nn = 0; for (let j = 0; j < 12; j++) { cc[j] = Math.max(0, c[j] - 0.5 * m); nn += cc[j] * cc[j]; } nn = Math.sqrt(nn) || 1;
      for (let l = 0; l < nl; l++) {
        if (labels[l].r < 0) { em[l] = e < 0.15 ? 2 : e < 0.3 ? 0.55 : -1; continue; }
        const tpl = tmpl[l]; let s = 0; for (let j = 0; j < 12; j++) s += cc[j] * tpl[j];
        em[l] = s / nn + bassW * b[labels[l].r] + bonus[l] - (e < 0.15 ? 1 : 0);
      }
    }
    let mx = -Infinity, am = 0; for (let l = 0; l < nl; l++) if (D[l] > mx) { mx = D[l]; am = l; }
    for (let l = 0; l < nl; l++) {
      const stay = D[l], sw = mx - pen;
      if (bi === 0 || stay >= sw) { ND[l] = em[l] + (bi === 0 ? 0 : stay); BP[bi * nl + l] = l; }
      else { ND[l] = em[l] + sw; BP[bi * nl + l] = am; }
    }
    [D, ND] = [ND, D];
  }
  let l = 0, mx = -Infinity; for (let i = 0; i < nl; i++) if (D[i] > mx) { mx = D[i]; l = i; }
  const path = new Array(nb); for (let bi = nb - 1; bi >= 0; bi--) { path[bi] = labels[l]; l = BP[bi * nl + l]; }
  return path;
}

/* ---------- drums ---------- */
function drumHits() {
  const R = S.R, D = R.drums; if (!D) return null;
  const n = D.length / 3, f = 1.6 - 0.12 * S.dsens, thr = [0.45 * f, 0.55 * f, 0.5 * f], hits = new Uint8Array(n * 3);
  for (let j = 0; j < n; j++) {
    if (R.energy[j >> 2] < 0.15 && !R.fromStems) continue;
    for (let b = 0; b < 3; b++) {
      const v = D[j * 3 + b]; if (v < thr[b]) continue;
      if (b > 0) { const pv = j > 0 ? D[(j - 1) * 3 + b] : 0, nv = j < n - 1 ? D[(j + 1) * 3 + b] : 0; if (v < pv || v < nv) continue; }
      hits[j * 3 + b] = 1;
    }
  }
  return hits;
}
// 16th-grid strum onsets for a bar. Drum onsets are a good proxy when the part has no note model.
function strumsFor(b) {
  const n = 4 * (b.b1 - b.b0), out = new Array(n).fill(false), H = S.hits;
  for (let k = 0; k < n; k++) {
    const st = b.b0 * 4 + k;
    out[k] = H && st * 3 + 3 <= H.length ? !!(H[st * 3] || H[st * 3 + 1] || H[st * 3 + 2]) : k % 4 === 0;
  }
  if (!out.some(Boolean)) for (let k = 0; k < n; k += 4) out[k] = true;
  return out;
}
const noteValue = (dur, spb) => { const n = dur / spb; return n >= 1.75 ? 'h' : n >= 0.9 ? 'q' : n >= 0.4 ? 'e' : 's'; };
function barPattern(b, hits) { const rows = ['', '', '']; for (let j = b.b0 * 4; j < b.b1 * 4; j++) for (let r = 0; r < 3; r++) rows[r] += hits[j * 3 + r] ? DROWS[r][1] : '-'; return rows; }
function drumGrid(rows, step = -1, cw = 12) {
  const n = rows[0].length, ch = 14, x0 = 26, W = x0 + n * cw + 2, H = 3 * ch + 4;
  let g = `<svg class="drumgrid" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Drum pattern">`;
  for (let r = 0; r < 3; r++) {
    g += `<text x="0" y="${r * ch + 11}" font-size="10" fill="var(--muted)" font-family="var(--font-mono)">${DROWS[r][0]}</text>`;
    for (let j = 0; j < n; j++) g += `<rect class="${rows[r][j] !== '-' ? 'hit' : j % 4 === 0 ? 'beat' : 'cell'}" x="${x0 + j * cw}" y="${r * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="2.5"/>`;
  }
  if (step >= 0) g += `<rect class="step" x="${x0 + step * cw - 1}" y="0" width="${cw}" height="${H}" rx="2.5"/>`;
  return g + '</svg>';
}
function drumSystem(ln) { const rep = ln.reps.length > 1 ? `   ×${ln.reps.length}` : ''; return `${fmt(ln.bars[0].t0)}${rep}\n` + DROWS.map((d, r) => `${d[0]}|` + ln.pats.map(p => p[r]).join('|') + '|').join('\n'); }

/* ---------- layout: segments, bars, lines ---------- */
function rebuild() {
  const R = S.R, path = decode(R, { smooth: S.smooth, sevenths: S.sevenths }); S.labels = path;
  const nb = path.length, period = nb > 1 ? (R.beats[nb - 1] - R.beats[0]) / (nb - 1) : 0.5;
  const same = (a, b) => a.r === b.r && a.q === b.q;
  S.segs = []; let st = 0;
  for (let i = 1; i <= nb; i++) if (i === nb || !same(path[i], path[st])) { S.segs.push({ l: path[st], b0: st, b1: i, t0: st === 0 ? 0 : R.beats[st], t1: i < nb ? R.beats[i] : R.duration }); st = i; }
  const cnt = [0, 0, 0, 0]; for (let i = 1; i < nb; i++) if (!same(path[i], path[i - 1])) cnt[i % 4] += 1;
  const ph = cnt.indexOf(Math.max(...cnt));
  S.bars = [];
  const pushBar = (b0, b1) => { const cells = []; for (let i = b0; i < b1; i++) { const last = cells[cells.length - 1]; if (last && same(last.l, path[i])) last.n++; else cells.push({ l: path[i], n: 1 }); } S.bars.push({ b0, b1, t0: R.beats[b0], t1: b1 < nb ? R.beats[b1] : Math.min(R.duration, R.beats[nb - 1] + period), cells }); };
  const down = downbeatIndex(R);
  if (down) {
    if (down[0] > 0) pushBar(0, down[0]);
    for (let k = 0; k < down.length; k++) {
      const a = down[k], b = k + 1 < down.length ? down[k + 1] : nb;
      if (b - a > 7) for (let x = a; x < b; x += 4) pushBar(x, Math.min(b, x + 4)); else pushBar(a, b);
    }
  } else {
    if (ph > 0) pushBar(0, ph);
    for (let b = ph; b < nb; b += 4) pushBar(b, Math.min(nb, b + 4));
  }
  S.lines = [];
  for (let i = 0; i < S.bars.length; i += 4) {
    const bars = S.bars.slice(i, i + 4);
    const key = bars.map(b => b.cells.map(c => c.l.r + ':' + c.l.q + ':' + c.n).join(',') + '/' + (b.b1 - b.b0)).join('|');
    const prev = S.lines[S.lines.length - 1];
    if (prev && prev.key === key) prev.reps.push(i); else S.lines.push({ key, bars, reps: [i] });
  }
  S.dlines = []; const hits = drumHits();
  if (hits) for (let i = 0; i < S.bars.length; i += 4) {
    const bars = S.bars.slice(i, i + 4), pats = bars.map(b => barPattern(b, hits)), key = pats.map(p => p.join('/')).join('|');
    const prev = S.dlines[S.dlines.length - 1];
    if (prev && prev.key === key) prev.reps.push(i); else S.dlines.push({ key, bars, pats, reps: [i] });
  }
  S.hits = hits;
  S.ntab = noteTab();
}
// the beat model marks the first beat of every bar
function downbeatIndex(R) {
  if (!R.downbeats || R.downbeats.length < 2) return null;
  const B = R.beats, out = []; let j = 0;
  for (const d of R.downbeats) {
    while (j + 1 < B.length && Math.abs(B[j + 1] - d) <= Math.abs(B[j] - d)) j++;
    if (Math.abs(B[j] - d) < 0.15 && (!out.length || j > out[out.length - 1])) out.push(j);
  }
  return out.length >= 2 ? out : null;
}

/* ---------- guitar 2: the notes it actually plays ---------- */
// Pitch track (MIDI per 20 ms frame, 0 = silent) into notes. Vibrato and small bends stay one note.
function notesFromMelody(mel, hop) {
  const notes = []; let i = 0;
  while (i < mel.length) {
    if (!mel[i]) { i++; continue; }
    const head = []; for (let k = i; k < Math.min(mel.length, i + 5) && mel[k]; k++) head.push(mel[k]);
    head.sort((a, b) => a - b); const ref = head[head.length >> 1];
    let j = i; while (j + 1 < mel.length && mel[j + 1] && Math.abs(mel[j + 1] - ref) < 0.8) j++;
    if (j - i + 1 >= 4) {
      const prev = notes[notes.length - 1], m = Math.round(ref);
      if (prev && prev.m === m && i * hop - prev.t1 < 0.045) prev.t1 = (j + 1) * hop; else notes.push({ t0: i * hop, t1: (j + 1) * hop, m });
    }
    i = j + 1;
  }
  // drop stray notes far below or above where this part plays (mostly sound leaking in from the other guitar)
  const byLen = notes.map(n => [n.m, n.t1 - n.t0]).sort((a, b) => a[0] - b[0]), total = byLen.reduce((a, x) => a + x[1], 0);
  let acc = 0, med = 0; for (const [m, d] of byLen) { acc += d; if (acc >= total / 2) { med = m; break; } }
  const kept = notes.filter(n => n.m >= med - 19 && n.m <= med + 24);
  // a note with nothing else around it for a few seconds is almost always a stray, not a phrase
  return kept.filter((n, i) => (i > 0 && n.t0 - kept[i - 1].t1 < 2.5) || (i < kept.length - 1 && kept[i + 1].t0 - n.t1 < 2.5));
}
const TUNINGS_TAB = {
  guitar: [
    { id: 'std', name: 'Standard', open: [40, 45, 50, 55, 59, 64] }, { id: 'dropd', name: 'Drop D', open: [38, 45, 50, 55, 59, 64] },
    { id: 'eb', name: 'E♭ standard', open: [39, 44, 49, 54, 58, 63] }, { id: 'd', name: 'D standard', open: [38, 43, 48, 53, 57, 62] },
    { id: 'dropcs', name: 'Drop C♯', open: [37, 44, 49, 54, 58, 63] }, { id: 'dropc', name: 'Drop C', open: [36, 43, 48, 53, 57, 62] },
    { id: 'dropb', name: 'Drop B', open: [35, 42, 47, 52, 56, 61] },
  ],
  bass: [
    { id: 'std', name: 'Standard', open: [28, 33, 38, 43] }, { id: 'dropd', name: 'Drop D', open: [26, 33, 38, 43] },
    { id: 'eb', name: 'E♭ standard', open: [27, 32, 37, 42] }, { id: 'dropcs', name: 'Drop C♯', open: [25, 32, 37, 42] },
    { id: 'five', name: '5-string', open: [23, 28, 33, 38, 43] },
  ],
};
const NOTE_WHO = { guitar: 'Guitar 1', lead: 'Guitar 2', bass: 'the bass' };
function tuningFor(inst) { const fam = inst === 'bass' ? 'bass' : 'guitar', id = inst === 'bass' ? S.btuning : S.tuning; return TUNINGS_TAB[fam].find(t => t.id === id) || TUNINGS_TAB[fam][0]; }
function stringLabels(open, tunId) {
  const names = tunId === 'eb' ? FLAT : SHARP, lab = open.map(m => names[m % 12]);
  if (open.length === 6 && lab[0] === 'E' && lab[5] === 'E') lab[5] = 'e';
  const w = Math.max(...lab.map(x => x.length)); return lab.map(x => x.padEnd(w, ' '));
}
// which notes the tab shows for an instrument, if any
function notesFor(inst) {
  if (inst === 'lead') return S.notes?.guitar2 || S.leadNotes || null;
  if ((S.tabSrc?.[inst] || 'chords') !== 'notes') return null;
  return inst === 'guitar' ? S.notes?.guitar1 || null : inst === 'bass' ? S.notes?.bass || null : null;
}
// Fingering. Notes struck together become one shape (one note per string, within a hand span); a dynamic program
// then keeps the hand in one position where it can.
function fingerings(group, open) {
  const ns = open.length, maxF = ns === 6 ? 22 : 20, out = [];
  const ms = group.map(n => { let m = n.m + T(); while (m < open[0]) m += 12; while (m > open[ns - 1] + maxF) m -= 12; return m; });
  const rec = (i, minS, acc) => {
    if (out.length > 400) return;
    if (i === ms.length) { const fr = acc.filter(x => x.f > 0).map(x => x.f); const lo = fr.length ? Math.min(...fr) : 0, hi = fr.length ? Math.max(...fr) : 0; if (hi - lo <= 4) out.push({ notes: acc.slice(), lo, hi }); return; }
    for (let s = minS; s < ns; s++) { const f = ms[i] - open[s]; if (f >= 0 && f <= maxF) { acc.push({ s, f }); rec(i + 1, s + 1, acc); acc.pop(); } }
  };
  rec(0, 0, []);
  if (!out.length) { // too many notes for one hand: keep the highest ones
    if (group.length > 1) return fingerings(group.slice(1), open);
    return [];
  }
  return out.map(c => { const fr = c.notes.map(x => x.f); c.cost = 0.03 * (c.lo + c.hi) / 2 + 0.12 * (c.hi - c.lo) + (c.hi > 17 ? 0.6 : 0) + (fr.every(f => f === 0) && group.length === 1 ? 0.25 : 0); return c; }).sort((x, y) => x.cost - y.cost).slice(0, 18);
}
function fretAll(groups, open) {
  const cand = groups.map(g => fingerings(g.notes, open));
  const pos = c => c.hi === 0 ? null : (c.lo + c.hi) / 2;
  const trans = (a, b, gap) => {
    const pa = pos(a), pb = pos(b); let x;
    if (pa == null || pb == null) x = 0.35; else { const d = Math.abs(pa - pb); x = 0.4 * Math.max(0, d - 2) + (d > 4 ? 1 : 0); }
    const sa = a.notes[a.notes.length - 1].s, sb = b.notes[b.notes.length - 1].s, ds = Math.abs(sa - sb); x += 0.1 * ds + (ds > 2 ? 0.3 : 0);
    return gap > 1.2 ? x * 0.25 : x;
  };
  const cost = [], back = [];
  for (let i = 0; i < cand.length; i++) {
    cost.push(cand[i].map(c => c.cost)); back.push(cand[i].map(() => -1));
    let p = i - 1; while (p >= 0 && !cand[p].length) p--;
    if (p < 0 || !cand[i].length) continue;
    const gap = groups[i].t - groups[p].tEnd;
    cand[i].forEach((c, j) => { let best = Infinity, bi = -1; cand[p].forEach((q, k) => { const v = cost[p][k] + trans(q, c, gap); if (v < best) { best = v; bi = k; } }); cost[i][j] += best; back[i][j] = bi; });
  }
  const pick = new Array(cand.length).fill(null);
  let i = cand.length - 1; while (i >= 0 && !cand[i].length) i--;
  if (i < 0) return pick;
  let j = 0, mn = Infinity; cost[i].forEach((v, k) => { if (v < mn) { mn = v; j = k; } });
  while (i >= 0) {
    pick[i] = cand[i][j]; const bj = back[i][j];
    let p = i - 1; while (p >= 0 && !cand[p].length) p--;
    if (p < 0) break; j = bj >= 0 ? bj : 0; i = p;
  }
  return pick;
}
function noteTab() {
  const notes = S.R && notesFor(S.inst); if (!notes || !notes.length || S.inst === 'drums' || S.inst === 'piano') return null;
  const R = S.R, B = R.beats, nb = B.length; if (!nb) return null;
  const period = nb > 1 ? (B[nb - 1] - B[0]) / (nb - 1) : 0.5, tun = tuningFor(S.inst);
  // every note onto the nearest 16th; notes on the same 16th are struck together
  const steps = new Map();
  for (const n of notes) {
    if (n.t1 - n.t0 < 0.06 || n.t0 < B[0] - 0.05) continue;
    let lo = 0, hi = nb - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (B[m] <= n.t0) lo = m; else hi = m - 1; }
    const len = (lo + 1 < nb ? B[lo + 1] : B[lo] + period) - B[lo], st = lo * 4 + Math.max(0, Math.round((n.t0 - B[lo]) / (len / 4)));
    const g = steps.get(st) || { st, t: n.t0, tEnd: n.t1, notes: [] }; if (!g.notes.some(x => x.m === n.m)) g.notes.push(n); g.tEnd = Math.max(g.tEnd, n.t1); steps.set(st, g);
  }
  const groups = [...steps.values()].sort((a, b) => a.st - b.st);
  for (const g of groups) { g.notes.sort((a, b) => a.m - b.m); if (g.notes.length > tun.open.length) g.notes = g.notes.slice(-tun.open.length); }
  const picks = fretAll(groups, tun.open), byStep = new Map(), spb = (R.beats[1] - R.beats[0]) || 0.5;
  groups.forEach((g, i) => { if (picks[i]) { const p = picks[i].notes.slice(); p.steps = Math.max(1, Math.min(16, Math.round((g.tEnd - g.t) / spb * 4))); byStep.set(g.st, p); } });
  const lines = [];
  for (let i = 0; i < S.bars.length; i += 4) {
    const bars = S.bars.slice(i, i + 4); let any = false;
    for (const b of bars) for (let st = b.b0 * 4; st < b.b1 * 4 && !any; st++) if (byStep.has(st)) any = true;
    const prev = lines[lines.length - 1];
    if (!any && prev && prev.rest) { prev.reps.push(i); prev.nbars += bars.length; }
    else lines.push({ bars, reps: [i], rest: !any, nbars: bars.length });
  }
  return { inst: S.inst, lines, byStep, tun, labels: stringLabels(tun.open, tun.id), who: NOTE_WHO[S.inst] || 'this part' };
}
function noteSystem(ln, tab = S.ntab) {
  if (ln.rest) return `${fmt(ln.bars[0].t0)}   ${ln.nbars} bar${ln.nbars === 1 ? '' : 's'} without ${tab.who}`;
  const ns = tab.tun.open.length, rows = new Array(ns).fill(''); let names = '', rhythm = '';
  const spb = (S.R.beats[1] - S.R.beats[0]) || 0.5;
  for (const b of ln.bars) {
    let w = 2; for (let st = b.b0 * 4; st < b.b1 * 4; st++) { const x = tab.byStep.get(st); if (x && x.some(y => y.f > 9)) w = 3; }
    const start = rows[0].length; let beat = b.b0;
    for (const c of b.cells) {
      const col = start + (beat - b.b0) * 4 * w, nm = chordName(c.l);
      if (col >= names.length + (names.length ? 1 : 0)) names = names.padEnd(col, ' ') + nm;
      beat += c.n;
    }
    for (let st = b.b0 * 4; st < b.b1 * 4; st++) {
      const x = tab.byStep.get(st);
      rhythm += (x ? noteValue(x.tEnd - x.t, spb) : '·').padEnd(w, ' ');
      for (let r = 0; r < ns; r++) { const hit = x && x.find(y => y.s === ns - 1 - r); rows[r] += hit ? ('-' + hit.f).padEnd(w, '-') : '-'.repeat(w); }
    }
    rhythm += '|'; for (let r = 0; r < ns; r++) rows[r] += '-|';
  }
  const rep = ln.reps.length > 1 ? `   ×${ln.reps.length}` : '', lab = tab.labels.slice().reverse();
  return `${fmt(ln.bars[0].t0)}${rep}\n${' '.repeat(lab[0].length + 1)}${names}\n${' '.repeat(lab[0].length + 1)}${rhythm}\n` + rows.map((r, i) => `${lab[i]}|${r}`).join('\n');
}

function tabSystem(ln) {
  const rep = ln.reps.length > 1 ? `   ×${ln.reps.length}` : '';
  const cp = effCapo();
  if (S.inst === 'piano') {
    const cells = ln.bars.map(b => b.cells.map(c => c.l.r < 0 ? 'N.C.' : `${chordName(c.l)} (${chordNotes(c.l).join(' ')})`).join('  '));
    return `${fmt(ln.bars[0].t0)}${rep}
| ${cells.join(' | ')} |`;
  }
  const ns = INSTR[S.inst].strings.length, rows = new Array(ns).fill(''); let names = '', rhythm = '';
  for (const b of ln.bars) {
    const shapes = b.cells.map(c => { const sh = shapeFor(c.l); return sh ? sh.map(f => f < 0 ? '-' : String(f)) : new Array(ns).fill('-'); });
    const tw = Math.max(1, ...shapes.flat().map(x => x.length)), cw = tw > 1 ? tw + 1 : 2;
    const strums = strumsFor(b); let k = 0;
    for (let i = 0; i < b.cells.length; i++) {
      const nm = chordName(b.cells[i].l, cp), toks = shapes[i], n = 4 * b.cells[i].n;
      names += nm.padEnd(n * cw, ' ');
      for (let j = 0; j < n; j++, k++) {
        const hit = strums[k];
        rhythm += (hit ? ' ' + (j % 2 === 0 ? 'v' : '^') : ' ·').padEnd(cw, ' ');
        for (let s = 0; s < ns; s++) rows[s] += hit ? ('-' + toks[ns - 1 - s]).padEnd(cw, '-') : '-'.repeat(cw);
      }
    }
    names += ' '; rhythm += '|'; for (let s = 0; s < ns; s++) rows[s] += '|';
  }
  const lab = [...INSTR[S.inst].strings].reverse();
  return `${fmt(ln.bars[0].t0)}${cp ? '   capo ' + cp : ''}\n  ${names}\n${' '.repeat(lab[0].length + 1)}${rhythm}\n` + rows.map((r, i) => `${lab[i]}|${r}${i === 1 ? rep : ''}`).join('\n');
}

function exportText() {
  const R = S.R, lines = [];
  lines.push(S.song.name); lines.push('Made with Song CSI by witheringtodeath_. Automatic chord detection, check by ear.');
  if (S.inst === 'drums') {
    lines.push('Instrument: Drums (HH = hi-hat or cymbal, SD = snare, BD = kick; 16th notes)');
    lines.push(`Tempo: ${Math.round(R.tempo)} BPM`); lines.push(''); lines.push('DRUM TAB (4 bars per line)');
    for (const ln of S.dlines) { lines.push(drumSystem(ln).replace(/×/g, 'x')); lines.push(''); }
    return lines.join('\n');
  }
  const nt = S.ntab;
  const instName = nt ? `${INSTR[S.inst].label}, the notes it plays (${nt.tun.name} tuning: ${nt.labels.map(x => x.trim()).join(' ')})` : { guitar: 'Guitar 1 (standard tuning E A D G B e)', lead: 'Guitar 2 (triads on G B e, standard tuning)', bass: 'Bass (E A D G)', piano: 'Piano' }[S.inst];
  const cp = effCapo();
  lines.push(`Instrument: ${instName}`);
  lines.push(`Key: ${keyName()}   Tempo: ${Math.round(R.tempo)} BPM   ${cp ? 'Capo ' + cp + ' (chord names are shapes)' : ''}`);
  if (S.inst !== 'piano') lines.push(`Solo scale: ${soloScale().name}`);
  lines.push('');
  const seen = new Set();
  if (!nt) {
    lines.push(S.inst === 'piano' ? 'CHORD NOTES' : S.inst === 'bass' ? 'ROOT + FIFTH (E A D G)' : 'SHAPES (' + INSTR[S.inst].strings.join(' ') + ')');
    for (const s of S.segs) { if (s.l.r < 0) continue; const nm = chordName(s.l, cp); if (seen.has(nm)) continue; seen.add(nm); lines.push(`  ${nm.padEnd(6)} ${S.inst === 'piano' ? chordNotes(s.l).join(' ') : shapeStr(shapeFor(s.l))}`); }
  }
  lines.push(''); lines.push('CHORDS (4 bars per line)');
  for (const ln of S.lines) lines.push(`${fmt(ln.bars[0].t0).padStart(5)}  | ` + ln.bars.map(b => b.cells.map(c => chordName(c.l, cp)).join(' ').padEnd(10)).join(' | ') + ' |' + (ln.reps.length > 1 ? ` x${ln.reps.length}` : ''));
  lines.push(''); lines.push(S.inst === 'piano' ? 'NOTES' : nt ? 'TAB (16th notes, 4 bars per line)' : 'TAB');
  lines.push('Rhythm: v = downstroke, ^ = upstroke; q = quarter, e = eighth, s = 16th, h = half, · = sustain.');
  for (const ln of nt ? nt.lines : S.lines) { lines.push((nt ? noteSystem(ln) : tabSystem(ln)).replace(/×/g, 'x')); lines.push(''); }
  return lines.join('\n');
}
