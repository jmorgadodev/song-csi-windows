// Time-stretch worker: phase vocoder with identity phase locking and transient phase reset.
// Stretches one channel by `ratio` (output length = input length * ratio) without changing pitch.
'use strict';

function makeComplexFFT(n) {
  const levels = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  const cs = new Float64Array(n / 2), sn = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / n); sn[i] = Math.sin(2 * Math.PI * i / n); }
  // in-place transform of (re, im); inverse when inv = true (unscaled)
  return (re, im, inv) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    const sg = inv ? -1 : 1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half, c = cs[k], s = sg * sn[k];
          const tr = re[b] * c + im[b] * s, ti = im[b] * c - re[b] * s;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

function stretch(x, ratio, onProgress) {
  const N = 2048, Hs = 512, H = N / 2 + 1, len = x.length;
  if (Math.abs(ratio - 1) < 1e-6) return x.slice();
  const outLen = Math.round(len * ratio), Ha = Hs / ratio;
  const win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const fft = makeComplexFFT(N);
  const re = new Float64Array(N), im = new Float64Array(N);
  const mag = new Float64Array(H), ph = new Float64Array(H), prevPh = new Float64Array(H), synPh = new Float64Array(H), prevSyn = new Float64Array(H);
  const out = new Float32Array(outLen + N);
  const frames = Math.ceil(outLen / Hs) + 2;
  const TWO_PI = 2 * Math.PI, omega = new Float64Array(H); for (let k = 0; k < H; k++) omega[k] = TWO_PI * k / N;
  const peaks = new Int32Array(H);
  let prevStart = 0, prevEnergy = 0, prevHF = 0;
  for (let m = 0; m < frames; m++) {
    const start = Math.round(m * Ha) - N / 2;
    for (let i = 0; i < N; i++) { const j = start + i; re[i] = (j >= 0 && j < len ? x[j] : 0) * win[i]; im[i] = 0; }
    fft(re, im, false);
    let energy = 0, hf = 0;
    for (let k = 0; k < H; k++) { const a = re[k], b = im[k]; const mg = Math.sqrt(a * a + b * b); mag[k] = mg; ph[k] = Math.atan2(b, a); energy += mg * mg; if (k > H / 8) hf += mg; }
    // a sharp rise in energy and high frequencies marks a transient: restart phases there to keep attacks crisp
    const transient = m > 0 && energy > 2.2 * prevEnergy + 1e-9 && hf > 1.6 * prevHF + 1e-9;
    if (m === 0 || transient) {
      for (let k = 0; k < H; k++) synPh[k] = ph[k];
    } else {
      const hopA = start - prevStart || 1;
      let np = 0;
      for (let k = 1; k < H - 1; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) peaks[np++] = k;
      if (np === 0) { peaks[np++] = 1; }
      // phase of each peak advances by its own instantaneous frequency
      for (let p = 0; p < np; p++) {
        const k = peaks[p];
        let d = ph[k] - prevPh[k] - omega[k] * hopA; d -= TWO_PI * Math.round(d / TWO_PI);
        const inst = omega[k] + d / hopA;
        synPh[k] = prevSyn[k] + inst * Hs;
      }
      // every other bin follows the peak that dominates its region (identity phase locking)
      let p = 0;
      for (let k = 0; k < H; k++) {
        while (p + 1 < np && Math.abs(peaks[p + 1] - k) < Math.abs(peaks[p] - k)) p++;
        const pk = peaks[p];
        if (k !== pk) synPh[k] = synPh[pk] + (ph[k] - ph[pk]);
      }
    }
    prevEnergy = energy; prevHF = hf; prevStart = start;
    for (let k = 0; k < H; k++) { prevPh[k] = ph[k]; prevSyn[k] = synPh[k]; }
    // rebuild the spectrum with new phases and overlap-add
    for (let k = 0; k < H; k++) { re[k] = mag[k] * Math.cos(synPh[k]); im[k] = mag[k] * Math.sin(synPh[k]); }
    for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    fft(re, im, true);
    const o = m * Hs - N / 2;
    for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < out.length) out[j] += re[i] / N * win[i]; }
    if (onProgress && (m & 255) === 0) onProgress(m / frames);
  }
  // Hann^2 at 75% overlap sums to 1.5
  const res = new Float32Array(outLen); for (let i = 0; i < outLen; i++) res[i] = out[i] / 1.5;
  return res;
}

if (typeof self !== 'undefined' && typeof window === 'undefined' && typeof module === 'undefined') {
  self.onmessage = e => {
    const { job, data, ratio } = e.data;
    try {
      let last = 0;
      const out = stretch(data, ratio, p => { const now = Date.now(); if (now - last > 150) { last = now; self.postMessage({ job, type: 'progress', p }); } });
      self.postMessage({ job, type: 'done', data: out }, [out.buffer]);
    } catch (err) { self.postMessage({ job, type: 'error', message: String(err && err.message || err) }); }
  };
}
if (typeof module !== 'undefined') module.exports = { stretch, makeComplexFFT };
