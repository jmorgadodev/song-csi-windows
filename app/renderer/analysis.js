// Analysis worker: beat tracking, key, beat-synchronous chroma and bass, and drum onsets on a 16th grid.
// Runs off the main thread. Input arrays are mono Float32Arrays at 11025 Hz (and 22050 Hz for drums).
'use strict';
const SR = 11025;

function makeFFT(n) {
  const levels = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  const cs = new Float64Array(n / 2), sn = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / n); sn[i] = Math.sin(2 * Math.PI * i / n); }
  const re = new Float64Array(n), im = new Float64Array(n);
  return (input, mag) => {
    for (let i = 0; i < n; i++) { re[rev[i]] = input[i]; im[rev[i]] = 0; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cs[k] + im[b] * sn[k];
          const ti = im[b] * cs[k] - re[b] * sn[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let i = 0; i <= n / 2; i++) mag[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
  };
}
function stft(x, N, hop, onFrame, prog) {
  const fft = makeFFT(N), win = new Float64Array(N), buf = new Float64Array(N), mag = new Float64Array(N / 2 + 1);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const nF = Math.floor(x.length / hop) + 1;
  for (let k = 0; k < nF; k++) {
    const st = k * hop - N / 2;
    for (let i = 0; i < N; i++) { const j = st + i; buf[i] = (j >= 0 && j < x.length) ? x[j] * win[i] : 0; }
    fft(buf, mag); onFrame(mag, k);
    if (prog && (k & 1023) === 0) prog(k / nF);
  }
  return nF;
}
function pitchMap(N, pLo, pHi) {
  const map = [];
  for (let p = pLo; p <= pHi; p++) {
    const bins = [], w = [];
    const fLo = 440 * Math.pow(2, (p - 1 - 69) / 12), fHi = 440 * Math.pow(2, (p + 1 - 69) / 12);
    for (let b = Math.max(1, Math.floor(fLo * N / SR)); b <= Math.ceil(fHi * N / SR) && b <= N / 2; b++) {
      const f = b * SR / N, pb = 69 + 12 * Math.log2(f / 440), d = Math.abs(pb - p);
      if (d < 1) { bins.push(b); w.push(1 - d); }
    }
    map.push({ bins, w });
  }
  return map;
}
function krumhansl(ch) {
  const maj = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const min = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const corr = (a, b) => { const ma = a.reduce((s, v) => s + v) / 12, mb = b.reduce((s, v) => s + v) / 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db + 1e-12); };
  let best = { r: -2 };
  for (let t = 0; t < 12; t++) {
    const rot = p => p.map((_, i) => p[(i - t + 12) % 12]);
    const a = corr(ch, rot(maj)), b = corr(ch, rot(min));
    if (a > best.r) best = { r: a, tonic: t, mode: 'major' };
    if (b > best.r) best = { r: b, tonic: t, mode: 'minor' };
  }
  return { tonic: best.tonic, mode: best.mode };
}

// spectral-flux onset envelope at 11025 Hz, hop 256
function onsetEnvelope(x, report, from, to) {
  const OH = 256, ON = 1024, NBAND = 40, bandOf = new Int16Array(ON / 2 + 1).fill(-1);
  for (let b = 1; b <= ON / 2; b++) { const f = b * SR / ON; if (f < 40 || f > 5200) continue; bandOf[b] = Math.min(NBAND - 1, Math.floor(NBAND * Math.log(f / 40) / Math.log(5200 / 40))); }
  let prev = null; const flux = [];
  stft(x, ON, OH, (mag) => {
    const pw = new Float64Array(NBAND);
    for (let b = 1; b <= ON / 2; b++) if (bandOf[b] >= 0) pw[bandOf[b]] += mag[b] * mag[b];
    const db = pw.map(v => 10 * Math.log10(v + 1e-6));
    let f = 0; if (prev) for (let i = 0; i < NBAND; i++) { const d = db[i] - prev[i]; if (d > 0) f += d; }
    flux.push(f / NBAND); prev = db;
  }, p => report('Finding the beat', from + (to - from) * p));
  const n = flux.length, on = new Float64Array(n); let acc = 0;
  for (let i = 0; i < n; i++) { on[i] = flux[i]; acc += on[i] * on[i]; }
  const sd = Math.sqrt(acc / n) || 1; for (let i = 0; i < n; i++) on[i] /= sd;
  return on;
}

function analyze(inp, report) {
  const { mix11, harm11, bass11, drums22, drums11, duration, drumsIsolated } = inp;
  const fps = SR / 256;

  // 1) beats: from the beat model when it ran, otherwise from the onsets of the mix (plus the isolated drums)
  let beats;
  if (inp.beats && inp.beats.length >= 4) { beats = Array.from(inp.beats).filter(t => t >= 0 && t < duration); report('Finding the beat', 0.24); }
  else {
    report('Finding the beat', 0.02);
    let on = onsetEnvelope(mix11, report, 0.02, drums11 ? 0.12 : 0.2);
    if (drums11) { const od = onsetEnvelope(drums11, report, 0.12, 0.2); const n2 = Math.min(on.length, od.length); const o = new Float64Array(n2); for (let i = 0; i < n2; i++) o[i] = 0.5 * on[i] + od[i]; on = o; }
    const n = on.length;
    report('Finding the tempo', 0.21);
    const TW = 384, maxLag = Math.ceil(60 * fps / 40), minLag = Math.floor(60 * fps / 240);
    const hw = new Float64Array(TW); for (let i = 0; i < TW; i++) hw[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / TW);
    const tg = new Float64Array(maxLag + 2), seg = new Float64Array(TW); let nwin = 0;
    for (let c = 0; c < n; c += 8) {
      for (let i = 0; i < TW; i++) { const j = c - TW / 2 + i; seg[i] = (j >= 0 && j < n) ? on[j] * hw[i] : 0; }
      let a0 = 0; for (let i = 0; i < TW; i++) a0 += seg[i] * seg[i]; if (a0 <= 1e-9) continue;
      for (let lag = 1; lag <= maxLag + 1; lag++) { let s = 0; for (let i = 0; i + lag < TW; i++) s += seg[i] * seg[i + lag]; tg[lag] += s / a0; }
      nwin++;
    }
    let bestLag = 20, bestV = -Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      const bpm = 60 * fps / lag, v = Math.log1p(1e6 * tg[lag] / (nwin || 1)) - 0.5 * (Math.log2(bpm / 120)) ** 2;
      if (v > bestV) { bestV = v; bestLag = lag; }
    }
    const ya = tg[bestLag - 1], yb = tg[bestLag], yc = tg[bestLag + 1], den = ya - 2 * yb + yc;
    const P = bestLag + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (ya - yc) / den)) : 0);
    const score = new Float64Array(n), back = new Int32Array(n).fill(-1), tight = 100;
    for (let t = 0; t < n; t++) {
      let best = -Infinity, bi = -1;
      const lo = Math.max(0, t - Math.round(2 * P)), hi = t - Math.round(P / 2);
      for (let p = lo; p <= hi; p++) { const v = score[p] - tight * Math.log((t - p) / P) ** 2; if (v > best) { best = v; bi = p; } }
      if (bi >= 0 && best > 0) { score[t] = on[t] + best; back[t] = bi; } else score[t] = on[t];
    }
    let end = n - 1, bs = -Infinity;
    for (let t = Math.max(0, n - Math.round(P)); t < n; t++) if (score[t] > bs) { bs = score[t]; end = t; }
    const beatsF = []; for (let t = end; t >= 0; t = back[t]) { beatsF.push(t); if (back[t] < 0) break; }
    beatsF.reverse();
    const x = mix11;
    const rmsAt = (t) => { const c = Math.round(t * SR), h = 1024; let s = 0, k = 0; for (let i = Math.max(0, c - h); i < Math.min(x.length, c + h); i++) { s += x[i] * x[i]; k++; } return Math.sqrt(s / (k || 1)); };
    beats = beatsF.map(f => f / fps);
    const rmsList = beats.map(rmsAt), rmsMed = [...rmsList].sort((a, b) => a - b)[Math.floor(rmsList.length / 2)] || 0;
    while (beats.length > 8 && rmsAt(beats[0]) < 0.05 * rmsMed) beats.shift();
    while (beats.length > 8 && rmsAt(beats[beats.length - 1]) < 0.03 * rmsMed) beats.pop();
    if (beats.length < 4) { beats = []; for (let t = 0; t < duration; t += 0.5) beats.push(t); }
  }

  // 2) harmony: pitch spectra (low register from a long window, upper register from a shorter one)
  const CH = 512, nC = Math.floor(harm11.length / CH) + 1;
  const L_LO = 28, L_HI = 59, NL = L_HI - L_LO + 1, H_LO = 60, H_HI = 88, NH = H_HI - H_LO + 1;
  const mapL = pitchMap(8192, L_LO, L_HI), mapH = pitchMap(4096, H_LO, H_HI);
  const lowSpec = (src, from, to, label) => {
    const out = new Float32Array(NL * nC);
    stft(src, 8192, CH, (mag, k) => { if (k >= nC) return; for (let i = 0; i < NL; i++) { const m = mapL[i]; let s = 0; for (let j = 0; j < m.bins.length; j++) s += m.w[j] * mag[m.bins[j]]; out[i * nC + k] = s; } }, p => report(label, from + (to - from) * p));
    return out;
  };
  report('Reading the harmony', 0.25);
  const HS = new Float32Array(NH * nC);
  stft(harm11, 4096, CH, (mag, k) => { if (k >= nC) return; for (let i = 0; i < NH; i++) { const m = mapH[i]; let s = 0; for (let j = 0; j < m.bins.length; j++) s += m.w[j] * mag[m.bins[j]]; HS[i * nC + k] = 2 * s; } }, p => report('Reading the harmony', 0.25 + 0.2 * p));
  const LS = lowSpec(harm11, 0.45, 0.6, 'Reading the harmony');
  const BSraw = bass11 === harm11 ? LS : lowSpec(bass11, 0.6, 0.72, 'Reading the bass');
  report('Writing chords', 0.73);
  const med5 = (A, NPx) => { const out = new Float32Array(A.length), v = [0, 0, 0, 0, 0];
    for (let i = 0; i < NPx; i++) for (let k = 0; k < nC; k++) { for (let d = -2; d <= 2; d++) v[d + 2] = A[i * nC + Math.min(nC - 1, Math.max(0, k + d))]; v.sort((a, b) => a - b); out[i * nC + k] = v[2]; } return out; };
  const LSm = med5(LS, NL), HSm = med5(HS, NH), BSm0 = BSraw === LS ? LSm : med5(BSraw, NL);
  const P_LO = 40, P_HI = 88, NP = P_HI - P_LO + 1, B_LO = 28, NB = 25;
  const pv = (p, k) => p < H_LO ? LSm[(p - L_LO) * nC + k] : HSm[(p - H_LO) * nC + k];
  const nb = beats.length, period = nb > 1 ? (beats[nb - 1] - beats[0]) / (nb - 1) : 0.5;
  const chroma = new Float32Array(nb * 12), bass = new Float32Array(nb * 12), energy = new Float32Array(nb);
  const total = new Array(12).fill(0);
  for (let bi = 0; bi < nb; bi++) {
    const t0 = beats[bi], t1 = bi + 1 < nb ? beats[bi + 1] : beats[bi] + period;
    const k0 = Math.max(0, Math.round(t0 * SR / CH)), k1 = Math.min(nC, Math.max(k0 + 1, Math.round(t1 * SR / CH)));
    const c = new Array(12).fill(0), b = new Array(12).fill(0); let e = 0;
    for (let k = k0; k < k1; k++) {
      for (let i = 0; i < NP; i++) { const p = P_LO + i, w = p < 60 ? 1 : p < 72 ? 0.7 : 0.45, v = pv(p, k); c[p % 12] += v * w; e += v; }
      for (let i = 0; i < NB; i++) { const p = B_LO + i, w = p < 41 ? 1 : 0.6; b[p % 12] += BSm0[(p - L_LO) * nC + k] * w; }
    }
    const cm = Math.max(...c) || 1, bm = Math.max(...b) || 1;
    for (let j = 0; j < 12; j++) { chroma[bi * 12 + j] = c[j] / cm; bass[bi * 12 + j] = b[j] / bm; total[j] += c[j] / cm + b[j] / bm; }
    energy[bi] = e / (k1 - k0);
  }
  const eSorted = Array.from(energy).sort((a, b) => a - b), eMed = eSorted[Math.floor(nb / 2)] || 1;
  for (let i = 0; i < nb; i++) energy[i] /= eMed;
  const key = krumhansl(total);
  const ibi = []; for (let i = 1; i < nb; i++) ibi.push(beats[i] - beats[i - 1]); ibi.sort((a, b) => a - b);
  const tempo = ibi.length ? 60 / ibi[Math.floor(ibi.length / 2)] : 0;

  // 3) drums: band onsets at 22.05 kHz on a 16th grid (percussive split first unless the drums are isolated)
  report('Listening to the drums', 0.76);
  const DSR = 22050, DN = 1024, DHOP = 256, dfps = DSR / DHOP, xd = drums22;
  const BANDS = [[30, 110], [160, 320], [1800, 5000], [6500, 10800]];
  const bb = BANDS.map(([lo, hi]) => [Math.max(1, Math.floor(lo * DN / DSR)), Math.min(DN / 2, Math.ceil(hi * DN / DSR))]);
  const NBIN = bb[3][1] + 1, nDF = Math.floor(xd.length / DHOP) + 1, SP = new Float32Array(nDF * NBIN);
  stft(xd, DN, DHOP, (mag, k) => { const o = k * NBIN; for (let b = 0; b < NBIN; b++) SP[o + b] = mag[b]; }, p => report('Listening to the drums', 0.76 + 0.1 * p));
  const lev = BANDS.map(() => new Float64Array(nDF));
  const med9 = new Float32Array(9);
  const median9 = () => { for (let i = 1; i < 9; i++) { const v = med9[i]; let j = i - 1; while (j >= 0 && med9[j] > v) { med9[j + 1] = med9[j]; j--; } med9[j + 1] = v; } return med9[4]; };
  for (let t = 0; t < nDF; t++) {
    const pw = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) for (let b = bb[k][0]; b <= bb[k][1]; b++) {
      const m = SP[t * NBIN + b];
      if (drumsIsolated) { pw[k] += m * m; continue; }
      for (let d = -4; d <= 4; d++) { const tt = Math.min(nDF - 1, Math.max(0, t + d)); med9[d + 4] = SP[tt * NBIN + b]; }
      const H = median9();
      for (let d = -4; d <= 4; d++) { const b2 = Math.min(NBIN - 1, Math.max(1, b + d)); med9[d + 4] = SP[t * NBIN + b2]; }
      const Pc = median9(), mask = (Pc * Pc) / (Pc * Pc + H * H + 1e-12);
      pw[k] += (m * mask) * (m * mask);
    }
    for (let k = 0; k < 4; k++) lev[k][t] = 10 * Math.log10(pw[k] + 1e-9);
    if ((t & 4095) === 0) report('Listening to the drums', 0.86 + 0.12 * t / nDF);
  }
  const onset = (L) => {
    const m = L.length, d = new Float64Array(m), o = new Float64Array(m), W = 6;
    for (let i = 2; i < m; i++) d[i] = Math.max(0, L[i] - Math.max(L[i - 2], L[i - 1] - 1.5));
    const pre = new Float64Array(m + 1); for (let i = 0; i < m; i++) pre[i + 1] = pre[i] + d[i];
    let acc = 0; for (let i = 0; i < m; i++) { const a = Math.max(0, i - W), b = Math.min(m, i + W + 1); o[i] = Math.max(0, d[i] - 1.2 * (pre[b] - pre[a]) / (b - a)); acc += o[i] * o[i]; }
    const sd = Math.sqrt(acc / m) || 1; for (let i = 0; i < m; i++) o[i] /= sd; return o;
  };
  const oK = onset(lev[0]), oB = onset(lev[1]), oC = onset(lev[2]), oH = onset(lev[3]);
  const nS = nb * 4, drums = new Float32Array(nS * 3);
  for (let bi = 0; bi < nb; bi++) {
    const t0 = beats[bi], ib = (bi + 1 < nb ? beats[bi + 1] : beats[bi] + period) - t0;
    for (let k = 0; k < 4; k++) {
      const tc = t0 + k * ib / 4, fc = Math.round(tc * dfps), f0 = Math.max(0, fc - 1), f1 = Math.min(oK.length - 1, fc + 2);
      let h = 0, s = 0, kk = 0;
      for (let f = f0; f <= f1; f++) { h = Math.max(h, oH[f]); s = Math.max(s, Math.sqrt(oB[f] * oC[f]) + 0.35 * oC[f]); kk = Math.max(kk, oK[f] - (drumsIsolated ? 0.1 : 0.25) * oC[f]); }
      const j = (bi * 4 + k) * 3; drums[j] = h; drums[j + 1] = s; drums[j + 2] = Math.max(0, kk);
    }
  }
  for (let b = 0; b < 3; b++) { const v = []; for (let j = 0; j < nS; j++) v.push(drums[j * 3 + b]); v.sort((p, q) => p - q); const p = v[Math.floor(v.length * 0.97)] || 1; for (let j = 0; j < nS; j++) drums[j * 3 + b] = Math.min(1.5, drums[j * 3 + b] / p); }
  report('Done', 1);
  return { duration, tempo, key, beats: Float32Array.from(beats), chroma, bass, energy, drums, fromStems: !!drums11 };
}

// Vocal melody: YIN pitch every 20 ms on the isolated vocals (16 kHz mono). Returns MIDI numbers, 0 where unvoiced.
function melody(x, report, opt = {}) {
  const fmin = opt.fmin || 70, fmax = opt.fmax || 1000, label = opt.label || 'Reading the vocal melody';
  const sr = 16000, hop = 320, W = 512, tauMin = Math.floor(sr / fmax), tauMax = Math.ceil(sr / fmin);
  const n = Math.max(0, Math.floor((x.length - W - tauMax) / hop));
  const rmsArr = new Float32Array(n);
  for (let f = 0; f < n; f++) { let s = 0; const o = f * hop; for (let i = 0; i < W; i++) s += x[o + i] * x[o + i]; rmsArr[f] = Math.sqrt(s / W); }
  const sorted = Array.from(rmsArr).sort((a, b) => a - b), ref = sorted[Math.floor(n * (opt.refPct || 0.9))] || 0, gate = Math.max(0.004, ref * (opt.gate || 0.12));
  // optional: the whole part this line was taken from. Frames where the line is only a small share of it are left out
  // (what leaks across from the other guitar is quiet next to it).
  let share = null;
  // Measured over about 1.5 s, because leaks come in short bursts.
  if (opt.whole) {
    const w = opt.whole, we = new Float64Array(n), le = new Float64Array(n + 1), wc = new Float64Array(n + 1);
    for (let f = 0; f < n; f++) { let s = 0; const o = f * hop; for (let i = 0; i < W; i++) { const v = w[o + i] || 0; s += v * v; } we[f] = s / W; }
    for (let f = 0; f < n; f++) { le[f + 1] = le[f] + rmsArr[f] * rmsArr[f]; wc[f + 1] = wc[f] + we[f]; }
    const span = Math.round((opt.shareSpan || 1.5) / 2 / (hop / sr)); share = new Float32Array(n);
    for (let f = 0; f < n; f++) { const a = Math.max(0, f - span), b = Math.min(n, f + span + 1); share[f] = Math.sqrt((le[b] - le[a]) / (wc[b] - wc[a] + 1e-12)); }
  }
  const out = new Float32Array(n), d = new Float64Array(tauMax + 2), yinThr = opt.yinThr || 0.15;
  for (let f = 0; f < n; f++) {
    if (rmsArr[f] < gate) continue;
    if (share && share[f] < opt.shareGate) continue;
    const o = f * hop;
    for (let tau = 1; tau <= tauMax + 1; tau++) { let s = 0; for (let i = 0; i < W; i++) { const df = x[o + i] - x[o + i + tau]; s += df * df; } d[tau] = s; }
    let run = 0, best = -1;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax + 1; tau++) { run += d[tau]; d[tau] = run > 0 ? d[tau] * tau / run : 1; }
    for (let tau = tauMin; tau <= tauMax; tau++) { if (d[tau] < yinThr) { while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++; best = tau; break; } }
    if (best < 0) continue;
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c, sh = den > 0 ? 0.5 * (a - c) / den : 0;
    const freq = sr / (best + sh);
    if (freq > fmin && freq < fmax) out[f] = 69 + 12 * Math.log2(freq / 440);
    if ((f & 511) === 0) report(label, f / n);
  }
  // smooth: fix octave slips against neighbours, drop blips shorter than 60 ms
  const fixed = out.slice();
  for (let f = 2; f < n - 2; f++) {
    if (!out[f]) continue;
    const nb = [out[f - 2], out[f - 1], out[f + 1], out[f + 2]].filter(Boolean).sort((p, q) => p - q);
    if (nb.length >= 2) { const med = nb[nb.length >> 1], diff = out[f] - med; if (Math.abs(Math.abs(diff) - 12) < 1.2) fixed[f] = out[f] - 12 * Math.sign(diff); }
  }
  for (let f = 0; f < n;) {
    if (!fixed[f]) { f++; continue; }
    let g = f; while (g < n && fixed[g]) g++;
    if (g - f < 3) for (let i = f; i < g; i++) fixed[i] = 0;
    f = g;
  }
  return fixed;
}

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'melody') {
      try { const out = melody(m.vocals16, (stage, p) => self.postMessage({ type: 'progress', job: m.job, stage, p }), m.opt || {}); self.postMessage({ type: 'result', job: m.job, R: out }, [out.buffer]); }
      catch (err) { self.postMessage({ type: 'error', job: m.job, message: String(err && err.message || err) }); }
      return;
    }
    if (m.type !== 'analyze') return;
    try {
      let last = 0;
      const R = analyze(m, (stage, p) => { const now = Date.now(); if (now - last > 80 || p >= 1) { last = now; self.postMessage({ type: 'progress', job: m.job, stage, p }); } });
      self.postMessage({ type: 'result', job: m.job, R }, [R.beats.buffer, R.chroma.buffer, R.bass.buffer, R.energy.buffer, R.drums.buffer]);
    } catch (err) { self.postMessage({ type: 'error', job: m.job, message: String(err && err.message || err) }); }
  };
}
