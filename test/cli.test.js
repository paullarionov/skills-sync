import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const cli = fileURLToPath(new URL('../bin/skills-sync.js', import.meta.url));
const source = '.agents/AGENTS.md';
const state = '.agents/.skills-sync.json';
const skill = '.agents/skills/review';
const copy = '.claude/skills/review';
const cursor = '.cursor/rules/skills-sync-review.mdc';
const markdown = `---
name: review
description: >-
  Review changes: check "edge cases"
  and error paths.
---
Follow [these steps](docs/steps.md).
`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'skills-sync-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const path = name => join(root, name);
  function put(name, content, mode = 0o644) {
    mkdirSync(dirname(path(name)), { recursive: true });
    writeFileSync(path(name), content, { mode });
  }
  function run(status, ...args) {
    const result = spawnSync(process.execPath, [cli, ...args, '--json', '--root', root], { encoding: 'utf8' });
    assert.equal(result.status, status, result.stdout + result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, status === 0);
    return report;
  }
  return {
    path, put, run, exists: name => existsSync(path(name)),
    get: name => readFileSync(path(name), 'utf8'),
    remove: name => rmSync(path(name), { recursive: true }),
  };
}

test('init and dry-run preserve the working tree until sync', t => {
  const { run, put, exists, get } = fixture(t);
  assert.match(run(2, 'sync').error, /init or import/);
  assert.equal(run(0, 'init', '--dry-run').written, 0);
  assert.ok(!exists(source));
  run(0, 'init');
  put(source, '# Custom\n');
  assert.equal(run(0, 'init').written, 0);
  assert.equal(get(source), '# Custom\n');
  assert.equal(run(0, '--dry-run').changes.length, 5);
  assert.equal(run(1, 'check').written, 0);
  assert.ok(!exists(state));
  assert.ok(!exists('CLAUDE.md'));
});

test('default sync generates each format, preserves bundles and is idempotent', t => {
  const { run, put, get, path } = fixture(t);
  put(source, '# Team\r\n');
  put(skill + '/SKILL.md', markdown);
  put(skill + '/docs/steps.md', 'Review the diff.');
  put(skill + '/assets/bytes.bin', Buffer.from([0, 255, 16]));
  put(skill + '/scripts/a.sh', '#!/bin/sh\nexit 1', 0o755);
  run(0);
  for (const name of ['AGENTS.md', 'CLAUDE.md', '.github/copilot-instructions.md']) {
    assert.equal(get(name), '# Team\n');
  }
  assert.equal(get('.cursor/rules/skills-sync.mdc'), '---\nalwaysApply: true\n---\n\n# Team\n');
  const rule = get(cursor);
  assert.deepEqual(parse(rule.split('---')[1]), {
    description: 'Review changes: check "edge cases" and error paths.', alwaysApply: false,
  });
  assert.ok(rule.includes(skill + '/SKILL.md'));
  assert.equal(get(copy + '/SKILL.md'), markdown);
  assert.equal(get(copy + '/docs/steps.md'), 'Review the diff.');
  assert.deepEqual(readFileSync(path(copy + '/assets/bytes.bin')), Buffer.from([0, 255, 16]));
  assert.ok(statSync(path(copy + '/scripts/a.sh')).mode & 0o111);
  assert.equal(run(0, 'sync').written, 0);
  assert.deepEqual(run(0, 'check').changes, []);
  assert.equal(run(0, 'import').written, 0);
});

test('check catches missing and changed outputs and never fixes them', t => {
  const { run, put, remove, get, exists } = fixture(t);
  put(source, 'old');
  run(0);
  put(source, 'new');
  remove('CLAUDE.md');
  const report = run(1, 'check');
  assert.equal(report.changes.length, 5);
  assert.equal(report.written, 0);
  assert.ok(!exists('CLAUDE.md'));
  assert.equal(get('AGENTS.md'), 'old');
  run(0);
  assert.equal(get('CLAUDE.md'), 'new');
  run(0, 'check');
});

test('conflicts prevent all writes and force only overwrites current outputs', t => {
  const { run, put, get, exists } = fixture(t);
  put(source, 'canonical');
  put('CLAUDE.md', 'local');
  assert.match(run(1).conflicts[0], /unmanaged/);
  assert.ok(!exists('AGENTS.md'));
  run(0, 'sync', '--force', '--dry-run');
  assert.equal(get('CLAUDE.md'), 'local');
  run(0, 'sync', '--force');
  assert.equal(get('CLAUDE.md'), 'canonical');
  put('AGENTS.md', 'changed');
  assert.match(run(1, 'check').conflicts[0], /locally modified/);
  assert.equal(run(1).written, 0);
  assert.equal(get('AGENTS.md'), 'changed');
});

test('prunes only unchanged tracked files and preserves adjacent custom files', t => {
  const { run, put, get, exists, remove } = fixture(t);
  put(source, 'Shared');
  put(skill + '/SKILL.md', markdown);
  put(skill + '/docs/steps.md', 'managed');
  run(0);
  put(copy + '/extra.txt', 'custom');
  put(copy + '/docs/steps.md', 'local');
  remove(skill);
  assert.match(run(1, '--force').conflicts[0], /before pruning/);
  assert.ok(exists(cursor));
  assert.equal(get(copy + '/docs/steps.md'), 'local');
  remove(copy + '/docs/steps.md');
  assert.ok(run(1, 'check').changes.some(c => c.action === 'remove'));
  run(0);
  assert.ok(!exists(cursor));
  assert.ok(!exists(copy + '/SKILL.md'));
  assert.equal(get(copy + '/extra.txt'), 'custom');
  run(0, 'check');
});

test('imports equivalent documents and entire skills from multiple tools', t => {
  const { run, put, get, exists } = fixture(t);
  put('CLAUDE.md', '# Common\n');
  put('AGENTS.md', '# Common\n');
  put('.github/copilot-instructions.md', '# Common\n');
  put('.github/skills/review/SKILL.md', markdown);
  put('.github/skills/review/docs/steps.md', 'Review the diff.');
  put('.cursor/rules/global.mdc', '---\nalwaysApply: true\n---\n# Common\n');
  put('.cursor/rules/react.mdc', '---\nglobs: "*.tsx"\n---\nReact only');
  assert.equal(run(0, 'import', '--dry-run').written, 0);
  assert.ok(!exists(source));
  const result = run(0, 'import');
  assert.match(result.warnings[0], /react.mdc/);
  assert.equal(get(source), '# Common\n');
  assert.equal(get(skill + '/docs/steps.md'), 'Review the diff.');
  run(0);
  run(0, 'check');
  assert.equal(run(0, 'import').written, 0);
});

test('import detects both instruction and supporting-file conflicts before any writes', t => {
  const { run, put, get, exists } = fixture(t);
  put('AGENTS.md', 'Codex');
  put('CLAUDE.md', 'Claude');
  for (const agent of ['claude', 'codex']) {
    put(`.${agent}/skills/review/SKILL.md`, markdown);
    put(`.${agent}/skills/review/docs/steps.md`, agent);
  }
  const result = run(1, 'import');
  assert.equal(result.conflicts.length, 2);
  assert.ok(!exists(source));
  assert.ok(!exists(skill));
  run(0, 'import', '--prefer', 'claude');
  assert.equal(get(source), 'Claude');
  assert.equal(get(skill + '/docs/steps.md'), 'claude');
  assert.equal(get('AGENTS.md'), 'Codex');
  run(1, 'import', '--prefer', 'codex');
  assert.equal(get(source), 'Claude');
  run(0, 'import', '--prefer', 'source');
});

test('skills alone are enough for import and generated copies do not revive removed skills', t => {
  const { run, put, remove, exists } = fixture(t);
  put(copy + '/SKILL.md', markdown);
  assert.match(run(0, 'import').warnings[0], /heading/);
  assert.ok(exists(skill + '/SKILL.md'));
  run(0);
  remove(skill);
  assert.equal(run(0, 'import').written, 0);
  assert.ok(!exists(skill));
});

test('warns at 201 lines and identifies enforceable rules outside code fences', t => {
  const { put, run } = fixture(t);
  put(source, 'Text\n'.repeat(200));
  assert.deepEqual(run(0).warnings, []);
  put(source, 'Text\n'.repeat(196) + 'Run npm test.\n~~~\nRun lint\n~~~\nNever commit keys.\n');
  const warnings = run(0).warnings;
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /201 lines/);
  assert.match(warnings[1], /:197 .*hook/);
  assert.match(warnings[2], /:201 .*hook/);
  run(0, 'check');
});

test('invalid input, options and malformed metadata return exit 2 before writing', t => {
  const { put, run, exists } = fixture(t);
  run(2, 'check', '--force');
  run(2, 'import', '--prefer', 'missing');
  run(2, 'no-such-command');
  run(2, 'import');
  put(source, '# Rules');
  put(skill + '/other.md', 'missing instructions');
  assert.match(run(2).error, /Missing .*SKILL.md/);
  put(skill + '/SKILL.md', markdown.replace('name: review', 'name: another'));
  assert.match(run(2).error, /must declare/);
  put(skill + '/SKILL.md', '---\nname: review\n---\nBody');
  assert.match(run(2).error, /description/);
  assert.ok(!exists('CLAUDE.md'));
});

test('refuses symlinked ancestors and bundled symlinks', t => {
  const { put, run, path, remove, exists } = fixture(t);
  put(source, '# Rules');
  put('outside/secret.txt', 'stay here');
  symlinkSync(path('outside'), path('.github'), 'dir');
  assert.match(run(2, '--force').error, /symlink/);
  assert.ok(!exists('outside/copilot-instructions.md'));
  remove('.github');
  put(skill + '/SKILL.md', markdown);
  symlinkSync(path('outside/secret.txt'), path(skill + '/link'));
  assert.match(run(2).error, /symlink/);
  assert.ok(!exists('CLAUDE.md'));
});

test('a tampered state cannot target arbitrary files or escape the skill directory', t => {
  const { put, run, get } = fixture(t);
  put(source, '# Rules');
  run(0);
  const digest = JSON.parse(get(state)).files['CLAUDE.md'];
  put('keep.txt', '# Rules');
  for (const name of ['keep.txt', '.claude/skills/review/../../../keep.txt']) {
    put(state, JSON.stringify({ version: 1, files: { [name]: digest } }));
    run(2, '--force');
    assert.equal(get('keep.txt'), '# Rules');
  }
});

test('only always-on Cursor rules are promoted and their order is stable', t => {
  const { put, get, exists, run } = fixture(t);
  put('.cursor/rules/local.mdc', '---\nalwaysApply: false\n---\nPrivate');
  assert.match(run(2, 'import').error, /local.mdc/);
  assert.ok(!exists(source));
  put('.cursor/rules/b.mdc', '---\nalwaysApply: true\n---\nSecond');
  put('.cursor/rules/a.mdc', '---\nalwaysApply: true\n---\nFirst');
  run(0, 'import');
  assert.equal(get(source), 'First\n\nSecond');
  assert.ok(exists('.cursor/rules/local.mdc'));
});

test('missing manifest is drift and identical outputs can be adopted safely', t => {
  const { put, get, run, remove } = fixture(t);
  put(source, 'Shared');
  run(0);
  const original = get(state);
  remove(state);
  assert.deepEqual(run(1, 'check').changes, [{ action: 'create', path: state }]);
  assert.equal(run(0).written, 1);
  assert.equal(get(state), original);
});
