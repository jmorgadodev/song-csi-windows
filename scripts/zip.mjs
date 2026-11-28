// Zip the packaged folder with Windows' bsdtar (fast, keeps the tree intact).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const folder = 'Song-CSI-win-x64';
const zip = path.join(dist, `${folder}.zip`);

if (!fs.existsSync(path.join(dist, folder))) throw new Error(`run "npm run pack" first (missing dist/${folder})`);
fs.rmSync(zip, { force: true });
execFileSync('tar', ['-a', '-c', '-f', zip, '-C', dist, folder], { stdio: 'inherit' });
const mb = (fs.statSync(zip).size / 1048576).toFixed(1);
console.log(`zipped -> ${zip} (${mb} MB)`);
