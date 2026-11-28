#!/usr/bin/env python3
"""Song CSI separation engine (by witheringtodeath_).

Splits a stereo WAV into instrument stems with Demucs (htdemucs_6s:
drums, bass, other, vocals, guitar, piano) and writes one FLAC per stem.

Progress goes to stdout as one JSON object per line:
  {"event": "stage", "stage": "loading" | "model" | "separating" | "writing"}
  {"event": "progress", "value": 0.0-1.0}
  {"event": "note", "message": "..."}
  {"event": "done", "stems": [...], "samplerate": 44100, "device": "mps"}
  {"event": "error", "message": "..."}
"""
import argparse
import json
import os
import sys
import traceback


def emit(**kw):
    sys.stdout.write(json.dumps(kw) + "\n")
    sys.stdout.flush()


def run(args):
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    emit(event="stage", stage="loading")
    import numpy as np
    import soundfile as sf
    import torch
    import demucs.apply as dapply
    from demucs.apply import apply_model

    torch.set_num_threads(max(1, os.cpu_count() or 1))

    # Report chunk progress from inside apply_model instead of a terminal bar.
    class Progress:
        def __init__(self, iterable, *a, **kw):
            self.items = list(iterable)

        def __iter__(self):
            n = max(1, len(self.items))
            for i, item in enumerate(self.items):
                yield item
                emit(event="progress", value=round((i + 1) / n, 4))

    dapply.tqdm.tqdm = Progress

    emit(event="stage", stage="model")
    if args.test_random_model:
        from demucs.htdemucs import HTDemucs
        torch.manual_seed(0)
        model = HTDemucs(sources=["drums", "bass", "other", "vocals", "guitar", "piano"],
                         samplerate=44100, segment=7.8)
    else:
        from demucs.pretrained import get_model
        model = get_model(args.model)
    model.eval()
    sr_model = model.samplerate

    wav, sr = sf.read(args.input, dtype="float32", always_2d=True)  # (frames, channels)
    if wav.shape[1] == 1:
        wav = np.repeat(wav, 2, axis=1)
    wav = wav[:, :2]
    mix = torch.from_numpy(np.ascontiguousarray(wav.T))
    if sr != sr_model:
        import julius
        mix = julius.resample_frac(mix, sr, sr_model)
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    mix = (mix - mean) / std

    if args.device == "auto":
        device = "mps" if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available() else "cpu"
    else:
        device = args.device

    emit(event="stage", stage="separating", device=device)
    try:
        with torch.no_grad():
            out = apply_model(model, mix[None], device=device, shifts=1, split=True,
                              overlap=0.25, progress=True, num_workers=0)[0]
    except Exception as e:  # some GPU ops are missing on older systems: fall back to the CPU
        if device == "cpu":
            raise
        emit(event="note", message="Graphics acceleration failed, using the CPU instead (%s)" % str(e)[:160])
        device = "cpu"
        emit(event="stage", stage="separating", device=device)
        with torch.no_grad():
            out = apply_model(model, mix[None], device=device, shifts=1, split=True,
                              overlap=0.25, progress=True, num_workers=0)[0]

    out = out * std + mean
    emit(event="stage", stage="writing")
    os.makedirs(args.out, exist_ok=True)
    names = list(model.sources)
    for name, src in zip(names, out):
        data = np.clip(src.cpu().numpy().T, -1.0, 1.0)
        tmp = os.path.join(args.out, name + ".part.flac")
        sf.write(tmp, data, sr_model, subtype="PCM_16", format="FLAC")
        os.replace(tmp, os.path.join(args.out, name + ".flac"))
    emit(event="done", stems=names, samplerate=sr_model, device=device)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="htdemucs_6s")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--test-random-model", action="store_true", help="pipeline test without downloading weights")
    args = ap.parse_args()
    try:
        run(args)
    except Exception as e:
        emit(event="error", message=str(e)[:400], detail=traceback.format_exc()[-1500:])
        sys.exit(1)


if __name__ == "__main__":
    main()
