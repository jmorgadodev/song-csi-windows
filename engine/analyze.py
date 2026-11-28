#!/usr/bin/env python3
"""Song CSI listening models (by witheringtodeath_).

  song     beats and downbeats (Beat This!, CPJKU, MIT) and chord probabilities (BTC, Park et al., MIT)
  notes    the notes each guitar and the bass play (Basic Pitch, Spotify, Apache-2.0)
  parts    splits the guitar stem into lead and rhythm from those notes, for guitars that sit in the same place

Everything runs locally. One JSON object per line on stdout: {"event": "stage"|"progress"|"note"|"done"|"error", ...}.
"""
import argparse, base64, json, logging, os, sys, time, warnings

warnings.filterwarnings('ignore')
logging.disable(logging.WARNING)
os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')
HERE = os.path.dirname(os.path.abspath(__file__))
NOTES_VERSION = 1


def emit(**k):
    sys.stdout.write(json.dumps(k) + '\n'); sys.stdout.flush()


def b64f32(a):
    import numpy as np
    return base64.b64encode(np.ascontiguousarray(a, dtype=np.float32).tobytes()).decode('ascii')


def load(path, sr=None, mono=True):
    import numpy as np, soundfile as sf
    x, r = sf.read(path, dtype='float32', always_2d=True)
    if mono: x = x.mean(1)
    if sr and r != sr:
        import soxr
        x = soxr.resample(x, r, sr); r = sr
    return np.ascontiguousarray(x, dtype=np.float32), r


# ---------------------------------------------------------------- beats ----
def beats(mix_path, ckpt):
    import numpy as np, torch
    from beat_this.inference import Audio2Beats
    torch.set_num_threads(max(1, (os.cpu_count() or 4) - 1))
    x, sr = load(mix_path, 22050)
    tracker = Audio2Beats(checkpoint_path=ckpt, device='cpu', dbn=False)
    b, d = tracker(x, sr)
    return [round(float(t), 4) for t in b], [round(float(t), 4) for t in d]


# --------------------------------------------------------------- chords ----
# BTC's large vocabulary: 12 roots x 14 qualities, then X (unknown) and N (no chord).
# We keep every quality (maj, m, 7, m7, dim, aug, 6, m6, maj7, m(maj7), dim7, m7b5, sus2, sus4)
# instead of folding them into four classes; the renderer chooses how many to display.
BTC_QUAL = ['min', 'maj', 'dim', 'aug', 'min6', 'maj6', 'min7', 'minmaj7', 'maj7', '7', 'dim7', 'hdim7', 'sus2', 'sus4']
# BTC order -> our order (our first four stay maj, m, 7, m7 for backwards compatibility)
REORDER = [1, 0, 4, 5, 6, 7, 3, 9, 8, 2, 10, 11, 12, 13]


def chords(mix_path):
    import numpy as np, torch, librosa
    sys.path.insert(0, HERE)
    from btc.model import BTC_model
    cfg = dict(feature_size=144, timestep=108, num_chords=170, input_dropout=0.2, layer_dropout=0.2, attention_dropout=0.2, relu_dropout=0.2,
               num_layers=8, num_heads=4, hidden_size=128, total_key_depth=128, total_value_depth=128, filter_size=128, loss='ce', probs_out=False)
    ck = torch.load(os.path.join(HERE, 'btc', 'btc_model_large_voca.pt'), map_location='cpu', weights_only=False)
    model = BTC_model(config=cfg); model.load_state_dict(ck['model']); model.eval()
    x, sr = load(mix_path, 22050)
    # constant-Q features exactly as BTC was trained: 144 bins, 24 per octave, hop 2048, in 10 s pieces
    step, parts, i = int(22050 * 10.0), [], 0
    while i < len(x):
        seg = x[i:i + step]
        if len(seg) < 4096: seg = np.pad(seg, (0, 4096 - len(seg)))
        parts.append(librosa.cqt(seg, sr=sr, n_bins=144, bins_per_octave=24, hop_length=2048)); i += step
    feat = np.log(np.abs(np.concatenate(parts, axis=1)) + 1e-6).T
    feat = (feat - ck['mean']) / ck['std']
    T = 108; n = feat.shape[0]; pad = (T - n % T) % T
    feat = np.pad(feat, ((0, pad), (0, 0)))
    probs = []
    with torch.no_grad():
        f = torch.tensor(feat, dtype=torch.float32).unsqueeze(0)
        for t in range(feat.shape[0] // T):
            h, _ = model.self_attn_layers(f[:, t * T:(t + 1) * T, :])
            probs.append(torch.softmax(model.output_layer.output_projection(h), -1)[0].numpy())
    P = np.concatenate(probs)[:n]
    # keep all 14 qualities: 12 roots x 14 + no-chord (168). A light 3-frame average
    # removes frame-to-frame flicker without blurring real chord changes.
    P = np.pad(P, ((1, 1), (0, 0)), mode='edge')
    P = 0.25 * P[:-2] + 0.5 * P[1:-1] + 0.25 * P[2:]
    out = np.zeros((n, 169), np.float32)
    for c in range(168):
        out[:, (c // 14) * 14 + REORDER[c % 14]] += P[:, c]
    out[:, 168] = P[:, 168] + P[:, 169]
    return {'fps': 108 / 10.0, 'frames': int(n), 'labels': 169, 'data': b64f32(out)}


def cmd_song(a):
    res = {'v': 1}
    if a.beat_ckpt and os.path.exists(a.beat_ckpt):
        emit(event='stage', stage='beats'); t = time.time()
        try:
            b, d = beats(a.mix, a.beat_ckpt); res['beats'] = b; res['downbeats'] = d; res['beatSecs'] = round(time.time() - t, 2)
        except Exception as e: emit(event='note', message=f'Beat model: {e}')
    emit(event='progress', value=0.5)
    emit(event='stage', stage='chords'); t = time.time()
    try: res['chords'] = chords(a.mix); res['chordSecs'] = round(time.time() - t, 2)
    except Exception as e: emit(event='note', message=f'Chord model: {e}')
    emit(event='progress', value=1.0)
    return res


# ---------------------------------------------------------------- notes ----
_bp_model = None


def basic_pitch(path, lo, hi, cache):
    """Notes from Basic Pitch, cached next to the stem until the stem changes."""
    st = os.stat(path); key = f'{st.st_size}:{int(st.st_mtime)}:{lo}:{hi}:{NOTES_VERSION}'
    try:
        c = json.load(open(cache))
        if c.get('key') == key: return c['notes']
    except Exception: pass
    global _bp_model
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict, Model
    if _bp_model is None: _bp_model = Model(ICASSP_2022_MODEL_PATH)
    _, _, ev = predict(path, _bp_model, onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=70,
                       minimum_frequency=lo, maximum_frequency=hi, multiple_pitch_bends=False, melodia_trick=True)
    notes = sorted([[round(float(s), 3), round(float(e), 3), int(p), round(float(amp), 3)] for s, e, p, amp, *_ in ev])
    try: json.dump({'key': key, 'notes': notes}, open(cache, 'w'))
    except Exception: pass
    return notes


def stft_mag(x, n=2048, hop=512):
    import numpy as np
    w = np.hanning(n).astype(np.float32)
    nf = 1 + max(0, (len(x) - n)) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(nf)[:, None]
    out = np.empty((nf, n // 2 + 1), np.float32)
    for i in range(0, nf, 512):
        out[i:i + 512] = np.abs(np.fft.rfft(x[idx[i:i + 512]] * w, axis=1))
    return out


def shares(notes, g_path, g2_path):
    """For every guitar note, how much of its sound ended up in guitar 2 (0..1)."""
    import numpy as np
    g, sr = load(g_path, 22050); g2, _ = load(g2_path, 22050)
    m = min(len(g), len(g2)); g, g2 = g[:m], g2[:m]
    A = stft_mag(g2); B = stft_mag(g - g2); hop, binhz = 512 / sr, sr / 2048
    out = []
    for s, e, p, amp in notes:
        f0 = 440 * 2 ** ((p - 69) / 12)
        bins = [int(round(h * f0 / binhz)) for h in range(1, 9) if h * f0 < 8000]
        a, b = int(s / hop), max(int(s / hop) + 1, int(e / hop))
        if not bins or a >= len(A): out.append(0.0); continue
        ks = np.array([k + d for k in bins for d in (-1, 0, 1) if 0 <= k + d < A.shape[1]])
        e2 = float((A[a:b][:, ks] ** 2).sum()); e1 = float((B[a:b][:, ks] ** 2).sum())
        out.append(round(e2 / (e1 + e2 + 1e-12), 3))
    return out


def cmd_notes(a):
    res = {'v': NOTES_VERSION}
    g = os.path.join(a.stems, 'guitar.flac'); b = os.path.join(a.stems, 'bass.flac'); g2 = os.path.join(a.stems, 'guitar2.wav')
    if os.path.exists(g):
        emit(event='stage', stage='guitar-notes')
        notes = basic_pitch(g, 70, 1500, os.path.join(a.stems, 'notes_guitar.json'))
        emit(event='progress', value=0.45)
        sh = shares(notes, g, g2) if os.path.exists(g2) else None
        res['guitar'] = [n + [sh[i]] for i, n in enumerate(notes)] if sh else notes
        res['guitarShares'] = bool(sh)
    emit(event='progress', value=0.6)
    if os.path.exists(b):
        emit(event='stage', stage='bass-notes')
        res['bass'] = basic_pitch(b, 30, 420, os.path.join(a.stems, 'notes_bass.json'))
    emit(event='progress', value=1.0)
    return res


# ---------------------------------------------------------------- parts ----
def classify(notes):
    """Lead or rhythm for every note. Rhythm guitar plays chords: notes struck together, a fifth or more apart.
    The core of each chord (its lowest octave) sets a local ceiling; lead notes sit clearly above it.
    Overtones that the note finder reports high above a chord's root stay out of the ceiling."""
    import numpy as np
    if len(notes) < 20: return None
    n = len(notes); starts = np.array([x[0] for x in notes]); pitch = np.array([x[2] for x in notes])
    core = np.zeros(n, bool); i = 0
    while i < n:
        j = i
        while j + 1 < n and starts[j + 1] - starts[i] < 0.035: j += 1
        if j > i and pitch[i:j + 1].max() - pitch[i:j + 1].min() >= 5:
            core[i:j + 1] = pitch[i:j + 1] <= pitch[i:j + 1].min() + 12
        i = j + 1
    if core.sum() < 12: return None
    cs, cp = starts[core], pitch[core]
    glob = np.percentile(cp, 85)
    lead = np.zeros(n, bool)
    for k in range(n):
        near = (cs > starts[k] - 3) & (cs < starts[k] + 3)
        ceil = np.percentile(cp[near], 85) if near.sum() >= 6 else glob
        lead[k] = pitch[k] >= ceil + 3
    return lead


def cmd_parts(a):
    import numpy as np, soundfile as sf
    g = os.path.join(a.stems, 'guitar.flac')
    emit(event='stage', stage='guitar-notes')
    notes = basic_pitch(g, 70, 1500, os.path.join(a.stems, 'notes_guitar.json'))
    emit(event='progress', value=0.35)
    lead = classify(notes)
    if lead is None or lead.sum() < 8: return {'mode': 'none', 'reason': 'one-part'}
    dl = sum(notes[i][1] - notes[i][0] for i in range(len(notes)) if lead[i]); dr = sum(notes[i][1] - notes[i][0] for i in range(len(notes)) if not lead[i])
    if dl < 3 or dr < 3: return {'mode': 'none', 'reason': 'one-part'}
    emit(event='stage', stage='masks')
    x, sr = sf.read(g, dtype='float32', always_2d=True)
    N, H = 4096, 1024; NB = N // 2 + 1; binhz = sr / N
    win = np.sqrt(0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N) / N)).astype(np.float32)
    # one harmonic template per note: Gaussian peaks at its harmonics, about a third of a semitone wide
    k = np.arange(NB, dtype=np.float32)
    T = np.zeros((len(notes), NB), np.float32)
    for i, (s, e, p, amp) in enumerate(notes):
        f0 = 440 * 2 ** ((p - 69) / 12)
        for h in range(1, 31):
            f = h * f0
            if f > 9000: break
            c = f / binhz; sg = max(1.0, c * 0.02)
            lo, hi = int(max(0, c - 3 * sg)), int(min(NB, c + 3 * sg + 1))
            T[i, lo:hi] += amp * h ** -0.7 * np.exp(-0.5 * ((k[lo:hi] - c) / sg) ** 2)
    L = len(x); nF = (L + N - H) // H + 1
    import scipy.sparse as sp
    rows_l, cols_l, rows_r, cols_r = [], [], [], []
    for i, (s, e, p, amp) in enumerate(notes):
        f0, f1 = int((s * sr + N - H) // H), int((e * sr + N - H) // H) + 1
        for f in range(max(0, f0), min(nF, f1 + 2)):
            (rows_l if lead[i] else rows_r).append(f); (cols_l if lead[i] else cols_r).append(i)
    Al = sp.csr_matrix((np.ones(len(rows_l), np.float32), (rows_l, cols_l)), shape=(nF, len(notes)))
    Ar = sp.csr_matrix((np.ones(len(rows_r), np.float32), (rows_r, cols_r)), shape=(nF, len(notes)))
    out = np.zeros_like(x)
    pad = np.zeros((N - H + L + N, x.shape[1]), np.float32); pad[N - H:N - H + L] = x
    B = 256
    for f0 in range(0, nF, B):
        f1 = min(nF, f0 + B)
        Wl = np.asarray((Al[f0:f1] @ T)); Wr = np.asarray((Ar[f0:f1] @ T))
        Wl2, Wr2 = Wl * Wl, Wr * Wr
        tot = Wl2 + Wr2; d = 1e-3 * tot.max(1, keepdims=True) + 1e-12
        ls, rs = Wl.sum(1, keepdims=True), Wr.sum(1, keepdims=True)
        r0 = ls / (ls + rs + 1e-12)
        M = (Wl2 + d * r0) / (tot + d)
        idx = (np.arange(f0, f1)[:, None] * H) + np.arange(N)[None, :]
        for c in range(x.shape[1]):
            X = np.fft.rfft(pad[idx, c] * win, axis=1)
            y = np.fft.irfft(X * M, n=N, axis=1) * win * 0.5
            for j, f in enumerate(range(f0, f1)):
                a0 = f * H - (N - H)
                lo, hi = max(0, a0), min(L, a0 + N)
                if hi > lo: out[lo:hi, c] += y[j, lo - a0:hi - a0]
        emit(event='progress', value=0.4 + 0.58 * f1 / nF)
    sf.write(a.out, out, sr, subtype='PCM_16')
    return {'mode': 'parts', 'which': 'lead', 'lead': int(lead.sum()), 'rhythm': int((~lead).sum())}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['song', 'notes', 'parts', 'check'])
    ap.add_argument('--mix'); ap.add_argument('--stems'); ap.add_argument('--out'); ap.add_argument('--beat-ckpt')
    a = ap.parse_args()
    try:
        if a.cmd == 'check':
            import basic_pitch.inference, beat_this.inference, librosa, onnxruntime  # noqa: F401
            sys.path.insert(0, HERE); import btc.model  # noqa: F401
            res = {'ok': True}
        else:
            res = {'song': cmd_song, 'notes': cmd_notes, 'parts': cmd_parts}[a.cmd](a)
        emit(event='done', result=res)
    except Exception as e:
        import traceback
        emit(event='error', message=f'{type(e).__name__}: {e}', trace=traceback.format_exc()[-1500:])
        sys.exit(1)


if __name__ == '__main__':
    main()
