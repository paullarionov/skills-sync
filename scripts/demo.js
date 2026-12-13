import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = mkdtempSync(join(tmpdir(), 'skills-sync-demo-'));
const cli = fileURLToPath(new URL('../bin/skills-sync.js', import.meta.url));

function run(command, expected = 0) {
  console.log('$ skills-sync', command);
  const result = spawnSync(process.execPath, [cli, command], { cwd: root, stdio: 'inherit' });
  assert.equal(result.status, expected);
}

try {
  cpSync(new URL('../examples/store/.agents/', import.meta.url), join(root, '.agents'), {
    recursive: true, filter: path => !path.endsWith('.skills-sync.json'),
  });
  run('sync');
  run('check');
  console.log('\nEditing the shared shipping rule in .agents/AGENTS.md');
  appendFileSync(join(root, '.agents/AGENTS.md'), '\nCalculate free shipping after discounts.\n');
  run('check', 1);
  run('sync');
  run('check');
} finally {
  rmSync(root, { recursive: true, force: true });
}
