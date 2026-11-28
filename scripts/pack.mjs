// Package app/ + engine/ into a portable Windows build with @electron/packager.
import packager from '@electron/packager';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'app', 'package.json'), 'utf8'));
const out = path.join(root, 'dist');

const built = await packager({
  dir: path.join(root, 'app'),
  out,
  platform: 'win32',
  arch: 'x64',
  name: pkg.productName,
  executableName: pkg.productName,
  appVersion: pkg.version,
  icon: path.join(root, 'build', 'icon.ico'),
  extraResource: [path.join(root, 'engine')],
  asar: true,
  overwrite: true,
  prune: true,
  win32metadata: {
    CompanyName: pkg.author,
    FileDescription: pkg.description,
    ProductName: pkg.productName,
    InternalName: pkg.productName,
    OriginalFilename: `${pkg.productName}.exe`,
  },
});

const src = built[0];
const dest = path.join(out, 'Song-CSI-win-x64');
fs.rmSync(dest, { recursive: true, force: true });
fs.renameSync(src, dest);
console.log(`packaged -> ${dest}`);
