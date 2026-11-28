// Song CSI guitar splitter (worker). Separates the guitar stem into two guitars by where each one sits
// in the stereo image: the middle against the sides, or the left against the right.
// Only the second guitar is computed here, as a soft mask on the short-time spectrum. The first guitar is
// whatever is left (original minus guitar 2), so the two always add back up to the original exactly.
'use strict';
const N = 4096, H = 1024, NB = N / 2 + 1, BOX = 5, HALF = 2;
const win = new Float64Array(N);
for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));   // sqrt-Hann in and out; Hann at 75% overlap sums to 2
const rev = new Uint32Array(N);
{ const bits = Math.log2(N); for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; } }
const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = Math.sin(2 * Math.PI * i / N); }
function fft(re, im, inv) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
      const wr = cosT[k], wi = inv ? sinT[k] : -sinT[k], a = i + j, b = a + half;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
const smooth01 = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

// One pass over the song. For every frame it computes centred features (a 5-frame, 3-bin neighbourhood) and calls
// visit(frame, Lre, Lim, Rre, Rim, feat) where feat holds per-bin balance and in-phase correlation.
function pass(L, R, visit, onProgress) {
  const len = L.length, nF = Math.ceil((len + N - H) / H);
  const re = new Float64Array(N), im = new Float64Array(N);
  const ring = []; for (let r = 0; r < BOX; r++) ring.push({ Lr: new Float64Array(NB), Li: new Float64Array(NB), Rr: new Float64Array(NB), Ri: new Float64Array(NB), ll: new Float64Array(NB), rr: new Float64Array(NB), xr: new Float64Array(NB) });
  const sLL = new Float64Array(NB), sRR = new Float64Array(NB), sXR = new Float64Array(NB);
  const bal = new Float32Array(NB), cor = new Float32Array(NB), feat = { bal, cor };
  for (let f = 0; f < nF + HALF; f++) {
    const slot = ring[f % BOX];
    // drop the frame leaving the box
    if (f >= BOX) for (let k = 0; k < NB; k++) { sLL[k] -= slot.ll[k]; sRR[k] -= slot.rr[k]; sXR[k] -= slot.xr[k]; }
    if (f < nF) {
      const s0 = f * H - N + H;
      for (let i = 0; i < N; i++) { const n = s0 + i, w = win[i]; if (n >= 0 && n < len) { re[i] = L[n] * w; im[i] = R[n] * w; } else { re[i] = 0; im[i] = 0; } }
      fft(re, im, false);
      for (let k = 0; k < NB; k++) {
        const j = (N - k) % N, zr = re[k], zi = im[k], cr = re[j], ci = im[j];
        const lr = (zr + cr) * 0.5, li = (zi - ci) * 0.5, rr = (zi + ci) * 0.5, ri = (cr - zr) * 0.5;
        slot.Lr[k] = lr; slot.Li[k] = li; slot.Rr[k] = rr; slot.Ri[k] = ri;
        slot.ll[k] = lr * lr + li * li; slot.rr[k] = rr * rr + ri * ri; slot.xr[k] = lr * rr + li * ri;
      }
    } else { slot.Lr.fill(0); slot.Li.fill(0); slot.Rr.fill(0); slot.Ri.fill(0); slot.ll.fill(0); slot.rr.fill(0); slot.xr.fill(0); }
    if ((f & 63) === 63) {
      // re-add the box from scratch now and then, so rounding in the running sums can't drift
      sLL.fill(0); sRR.fill(0); sXR.fill(0);
      for (let r = 0; r < BOX; r++) { if (f - r < 0) continue; const q = ring[(f - r) % BOX]; for (let k = 0; k < NB; k++) { sLL[k] += q.ll[k]; sRR[k] += q.rr[k]; sXR[k] += q.xr[k]; } }
    } else for (let k = 0; k < NB; k++) { sLL[k] += slot.ll[k]; sRR[k] += slot.rr[k]; sXR[k] += slot.xr[k]; }
    const c = f - HALF; if (c < 0) continue;
    for (let k = 0; k < NB; k++) {
      const a = k > 0 ? k - 1 : k, b = k < NB - 1 ? k + 1 : k;
      const ll = Math.max(0, sLL[k] + 0.5 * (sLL[a] + sLL[b])), rr = Math.max(0, sRR[k] + 0.5 * (sRR[a] + sRR[b])), xr = sXR[k] + 0.5 * (sXR[a] + sXR[b]);
      const tot = ll + rr;
      if (!(tot > 1e-16)) { bal[k] = 0; cor[k] = 0; continue; }
      bal[k] = (rr - ll) / tot;
      const cr = xr / Math.sqrt(ll * rr + 1e-30);
      cor[k] = cr > 1 ? 1 : cr < -1 ? -1 : (cr === cr ? cr : 0);
    }
    const cs = ring[c % BOX];
    visit(c, cs.Lr, cs.Li, cs.Rr, cs.Ri, feat);
    if ((c & 127) === 0 && onProgress) onProgress(c / nF);
  }
  return nF;
}
// in the middle = both channels in phase and at about the same level. The threshold is strict because two takes of
// the same part (double tracking) are often briefly in phase too.
const centerMask = (bal, cor) => smooth01((cor * (1 - bal * bal) - 0.88) / 0.1);
const rightMask = bal => 0.5 + 0.5 * Math.tanh(3 * bal);

function split(L, R, sr, mode, onProgress) {
  const len = L.length, nF = Math.ceil((len + N - H) / H);
  // ---- pass 1: where the guitar energy sits, and which part behaves like a lead ----
  const parts = ['center', 'sides', 'left', 'right'];
  const fe = {}, fc = {}, ft = {}; for (const p of parts) { fe[p] = new Float32Array(nF); fc[p] = 0; ft[p] = 0; }
  const totF = new Float32Array(nF);
  let Etot = 0, corW = 0, balW = 0;
  const binHz = sr / N, kMax = Math.min(NB, Math.ceil(10000 / binHz));
  pass(L, R, (c, Lr, Li, Rr, Ri, { bal, cor }) => {
    let et = 0;
    for (let k = 1; k < kMax; k++) {
      const e = Lr[k] * Lr[k] + Li[k] * Li[k] + Rr[k] * Rr[k] + Ri[k] * Ri[k]; if (e === 0) continue;
      const mc = centerMask(bal[k], cor[k]), mr = rightMask(bal[k]), hz = k * binHz;
      et += e; corW += Math.max(0, cor[k]) * e; balW += Math.abs(bal[k]) * e;
      const ec = mc * e, es = e - ec, er = mr * e, el = e - er;
      fe.center[c] += ec; fe.sides[c] += es; fe.left[c] += el; fe.right[c] += er;
      fc.center += ec * hz; fc.sides += es * hz; fc.left += el * hz; fc.right += er * hz;
      ft.center += ec; ft.sides += es; ft.left += el; ft.right += er;
    }
    totF[c] = et; Etot += et;
  }, p => onProgress(p * 0.4));
  const stats = { center: Etot ? ft.center / Etot : 0, corr: Etot ? corW / Etot : 1, balance: Etot ? balW / Etot : 0 };
  const p95 = a => { const s = Array.from(a).sort((x, y) => x - y); return s[Math.floor(s.length * 0.95)] || 0; };
  const loud = p95(totF), live = []; for (let c = 0; c < nF; c++) if (totF[c] > loud * 0.002) live.push(c);
  const leadScore = p => {
    if (ft[p] <= 0 || !live.length) return -99;
    const ref = p95(fe[p]); let on = 0; for (const c of live) if (fe[p][c] > ref * 0.03) on++;
    const activity = on / live.length, centroid = fc[p] / ft[p];
    return Math.log2(Math.max(50, centroid)) - 2.5 * activity;
  };
  if (Etot < 1e-6) return { mode: 'none', reason: 'silent', stats };
  // how often something in the middle stands out (a solo in the middle may only last a few bars)
  let mid = 0; for (const c of live) if (fe.center[c] > 0.3 * totF[c]) mid++;
  stats.midActive = live.length ? mid / live.length : 0;
  if (mode === 'auto') {
    const lr = Math.min(ft.left, ft.right) / Math.max(1e-12, ft.left + ft.right);
    if ((stats.corr > 0.9 && stats.balance < 0.12) || stats.center > 0.86) return { mode: 'none', reason: 'one-place', stats };
    if (stats.center >= 0.12 || stats.midActive >= 0.05) mode = 'center';
    else if (lr > 0.18) mode = 'lr';
    else return { mode: 'none', reason: 'one-side', stats };
  }
  let which;
  if (mode === 'center') which = leadScore('center') >= leadScore('sides') - 0.3 ? 'center' : 'sides';
  else which = leadScore('left') > leadScore('right') + 0.3 ? 'left' : 'right';
  stats.lead = { center: leadScore('center'), sides: leadScore('sides'), left: leadScore('left'), right: leadScore('right') };
  // ---- pass 2: apply the mask for guitar 2 and resynthesise ----
  const outL = new Float32Array(len), outR = new Float32Array(len), re = new Float64Array(N), im = new Float64Array(N);
  const maskOf = which === 'center' ? (b, c) => centerMask(b, c) : which === 'sides' ? (b, c) => 1 - centerMask(b, c) : which === 'right' ? b => rightMask(b) : b => 1 - rightMask(b);
  let e2 = 0;
  pass(L, R, (c, Lr, Li, Rr, Ri, { bal, cor }) => {
    // pack both masked channels into one complex inverse FFT: z = a + i b
    for (let k = 0; k < NB; k++) {
      const m = maskOf(bal[k], cor[k]), ar = Lr[k] * m, ai = Li[k] * m, br = Rr[k] * m, bi = Ri[k] * m;
      re[k] = ar - bi; im[k] = ai + br;
      if (k > 0 && k < N / 2) { re[N - k] = ar + bi; im[N - k] = br - ai; }
    }
    fft(re, im, true);
    const s0 = c * H - N + H, g = 0.5 / N;
    for (let i = 0; i < N; i++) { const n = s0 + i; if (n < 0 || n >= len) continue; const w = win[i] * g; outL[n] += re[i] * w; outR[n] += im[i] * w; }
  }, p => onProgress(0.4 + p * 0.6));
  for (let i = 0; i < len; i++) { if (!Number.isFinite(outL[i])) outL[i] = 0; if (!Number.isFinite(outR[i])) outR[i] = 0; }
  for (let i = 0; i < len; i += 4) e2 += outL[i] * outL[i] + outR[i] * outR[i];
  stats.share = e2 * 4 / Math.max(1e-12, sumSq(L) + sumSq(R));
  return { mode, which, L: outL, R: outR, stats };
}
function sumSq(a) { let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] * a[i]; return s * 4; }

if (typeof self !== 'undefined' && typeof window === 'undefined' && typeof module === 'undefined') {
  self.onmessage = e => {
    const m = e.data;
    try {
      let last = 0;
      const r = split(m.L, m.R, m.sr, m.mode || 'auto', p => { const now = Date.now(); if (now - last > 100) { last = now; self.postMessage({ type: 'progress', job: m.job, p }); } });
      self.postMessage(Object.assign({ type: 'done', job: m.job }, r), r.L ? [r.L.buffer, r.R.buffer] : []);
    } catch (err) { self.postMessage({ type: 'error', job: m.job, message: String(err && err.message || err) }); }
  };
}
if (typeof module !== 'undefined') module.exports = { split, pass };
