// Guitar Pro-style tab rendering with VexFlow (MIT). The ASCII tab stays available for export.
(function () {
  'use strict';
  const F = window.VexFlow;
  const dur = n => n >= 16 ? 'w' : n >= 8 ? 'h' : n >= 4 ? '4' : n >= 2 ? '8' : '16';

  function positionsFrom(notes, ns) { return notes.map(y => ({ str: ns - y.s, fret: y.f })); }
  function note(positions, steps) {
    const n = new F.TabNote({ positions, duration: dur(steps) });
    n.renderOptions.drawStem = true;
    return n;
  }
  function barVoice(b, getStep) {
    const out = [], end = b.b1 * 4;
    let st = b.b0 * 4;
    while (st < end) {
      const x = getStep(st);
      if (x && x.positions.length) {
        const steps = Math.max(1, Math.min(end - st, x.steps || 1));
        out.push(note(x.positions, steps)); st += steps;
      } else { out.push(new F.GhostNote({ duration: '16' })); st++; }
    }
    return out;
  }
  function system(bars, getStep) {
    const div = document.createElement('div'); div.className = 'gp-system';
    const W = 1200, H = 168, pad = 10, bw = (W - 2 * pad) / bars.length;
    const renderer = new F.Renderer(div, F.Renderer.Backends.SVG);
    renderer.resize(W, H);
    const ctx = renderer.getContext();
    for (let i = 0; i < bars.length; i++) {
      const stave = new F.TabStave(pad + i * bw, 32, bw - 8, { numLines: 6 }).addTabGlyph();
      stave.setContext(ctx).drawWithStyle();
      const voice = new F.Voice(F.TIME4_4).setMode(F.VoiceMode.SOFT);
      voice.addTickables(barVoice(bars[i], getStep));
      new F.Formatter().joinVoices([voice]).formatToStave([voice], stave);
      voice.draw(ctx, stave);
    }
    return div;
  }

  function render() {
    const host = document.getElementById('tab');
    if (!host || !F || typeof S === 'undefined' || !S.R || S.view !== 'tab' || S.inst === 'drums' || S.inst === 'piano') return;
    host.querySelectorAll('.gp-wrap').forEach(n => n.remove());
    const nt = S.ntab, ns = nt ? nt.tun.open.length : INSTR[S.inst].strings.length;
    const wrap = document.createElement('div'); wrap.className = 'gp-wrap';
    const lines = nt ? nt.lines : S.lines;
    for (const ln of lines) {
      const title = document.createElement('div'); title.className = 'gp-title';
      const names = ln.bars.map(b => b.cells.map(c => chordName(c.l, effCapo())).join(' ')).join('   |   ');
      title.textContent = `${fmt(ln.bars[0].t0)}${ln.reps && ln.reps.length > 1 ? '  ×' + ln.reps.length : ''}   ${names}`;
      wrap.appendChild(title);
      const getStep = nt ? (st => {
        const g = nt.byStep.get(st);
        return g ? { positions: positionsFrom(g, ns), steps: g.steps || 1 } : null;
      }) : (st => {
        const bar = ln.bars.find(b => st >= b.b0 * 4 && st < b.b1 * 4);
        if (!bar) return null;
        const hits = strumsFor(bar), k = st - bar.b0 * 4;
        if (!hits[k]) return null;
        let steps = 1; while (k + steps < hits.length && !hits[k + steps]) steps++;
        let cell = bar.cells[0], from = bar.b0 * 4;
        for (const c of bar.cells) { if (st < from + 4 * c.n) { cell = c; break; } from += 4 * c.n; }
        const sh = shapeFor(cell.l);
        if (!sh) return null;
        const positions = sh.map((f, i) => ({ str: ns - i, fret: f })).filter(p => p.fret >= 0);
        return { positions, steps };
      });
      wrap.appendChild(system(ln.bars, getStep));
    }
    host.insertBefore(wrap, host.firstChild);
    let el = host.parentElement;
    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = 0;
      el = el.parentElement;
    }
  }
  window.renderVexTab = render;
})();
