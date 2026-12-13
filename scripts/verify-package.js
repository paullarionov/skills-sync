import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = mkdtempSync(join(tmpdir(), 'skills-sync-consumer-'));
const npm = (cwd, ...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  cwd, encoding: 'utf8',
});

try {
  const [pkg] = Object.values(JSON.parse(npm(process.cwd(), 'pack', '--json', '--pack-destination', root)));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
  cpSync(new URL('../examples/store/', import.meta.url), join(root, 'store'), { recursive: true });
  npm(root, 'install', '--save-dev', '--ignore-scripts', '--no-audit', './' + pkg.filename);
  const cli = (...args) => npm(root, 'exec', '--offline', '--no', '--', 'skills-sync', ...args).trim();
  assert.equal(cli('--version'), pkg.version);
  assert.equal(cli('check', '--root', 'store'), 'In sync.');
  cli('init');
  cli('sync');
  npm(root, 'ci', '--ignore-scripts', '--no-audit', '--offline');
  assert.equal(cli('check'), 'In sync.');
  console.log(`Verified ${pkg.filename} in a clean consumer project.`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
