// Build build/icon.ico from the site's 512 px app icon.
// Uses System.Drawing (Windows) to resize, then packs PNG frames into an ICO container.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'site', 'assets', 'img', 'song-csi-icon-512.png');
const out = path.join(root, 'build', 'icon.ico');
const sizes = [16, 24, 32, 48, 64, 128, 256];

if (!fs.existsSync(src)) throw new Error(`missing source icon: ${src}`);
fs.mkdirSync(path.dirname(out), { recursive: true });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'songcsi-icon-'));
const ps = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${src.replace(/'/g, "''")}')
foreach ($s in @(${sizes.join(',')})) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($src, 0, 0, $s, $s)
  $g.Dispose()
  $bmp.Save('${tmp.replace(/'/g, "''")}\\' + $s + '.png', [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
$src.Dispose()
`;
execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'inherit' });

const frames = sizes.map(s => ({ size: s, data: fs.readFileSync(path.join(tmp, `${s}.png`)) }));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
const entries = [];
let offset = 6 + frames.length * 16;
for (const f of frames) {
  const e = Buffer.alloc(16);
  e[0] = f.size >= 256 ? 0 : f.size;
  e[1] = f.size >= 256 ? 0 : f.size;
  e[2] = 0; e[3] = 0;
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(f.data.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += f.data.length;
  entries.push(e);
}
fs.writeFileSync(out, Buffer.concat([header, ...entries, ...frames.map(f => f.data)]));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`icon.ico written (${sizes.join(', ')} px) -> ${out}`);
