#!/usr/bin/env python3
"""Prepare a 44.1 kHz stereo WAV from a song's original file.

Fallback for Windows machines where the renderer's Web Audio mix cannot be rendered.
Runs with the engine's bundled Python, so it uses exactly the same audio libraries
as the separation engine. One JSON line on stdout.
"""
import argparse
import json
import sys
import traceback


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--input', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    try:
        import numpy as np
        import soundfile as sf
        x, sr = sf.read(a.input, dtype='float32', always_2d=True)
        if x.shape[1] == 1:
            x = np.repeat(x, 2, axis=1)
        if sr != 44100:
            try:
                import soxr
                x = soxr.resample(x, sr, 44100)
            except Exception:
                import torch
                import torchaudio
                t = torch.from_numpy(np.ascontiguousarray(x.T))
                t = torchaudio.functional.resample(t, sr, 44100)
                x = t.numpy().T
        x = np.ascontiguousarray(x[:, :2])
        sf.write(a.out, x, 44100, subtype='PCM_16', format='WAV')
        print(json.dumps({'ok': True, 'frames': len(x), 'samplerate': 44100}))
    except Exception as e:
        print(json.dumps({'ok': False, 'error': f'{type(e).__name__}: {e}', 'trace': traceback.format_exc()[-1000:]}))
        sys.exit(1)


if __name__ == '__main__':
    main()
