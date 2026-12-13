#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { repository, file } from '../src/files.js';
import { source, instructions } from '../src/source.js';
import { change, sync } from '../src/sync.js';
import { importSources } from '../src/import.js';

const help = `skills-sync [sync | init | check | import] [options]

  sync      Generate instructions and skills (default)
  init      Start a new .agents/AGENTS.md without overwriting existing files
  check     Report drift without writing, exit 1 if out of sync
  import    Collect existing instructions and skill bundles into .agents/

  --root DIR      Work in DIR instead of the current directory
  --dry-run       Preview changes without writing
  --force         Replace conflicting current outputs on sync
  --prefer NAME   Resolve import conflicts with source, claude, codex, cursor or copilot
  --json          Print a machine-readable report
  -h, --help      Show this help
  -v, --version   Show the package version

Exit codes are 0 for success, 1 for drift or conflicts and 2 for errors.`;

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: 'string', default: '.' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
      force: { type: 'boolean' },
      prefer: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help) return console.log(help);
  if (values.version) {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return console.log(pkg.version);
  }

  const command = positionals[0] ?? 'sync';
  if (positionals.length > 1 || !['sync', 'init', 'check', 'import'].includes(command)) {
    throw new Error('Expected sync, init, check or import. See --help.');
  }
  if (values.force && command !== 'sync') throw new Error('--force is only available for sync');
  if (values.prefer !== undefined && (command !== 'import' || !['source', ...Object.keys(instructions)].includes(values.prefer))) {
    throw new Error('Use import --prefer with source, claude, codex, copilot or cursor');
  }
  const repo = repository(values.root);
  const dryRun = Boolean(values['dry-run'] || command === 'check');
  const report = { command, dryRun, changes: [], conflicts: [], warnings: [], written: 0 };
  let plan;
  if (command === 'init') {
    plan = repo.read(source) ? [] : [change(source, undefined, file('# Project instructions\n'))];
  } else if (command === 'import') {
    plan = importSources(repo, report, values.prefer);
  } else {
    plan = sync(repo, report, values.force);
  }
  report.changes = plan.map(({ action, name }) => ({ action, path: name }));
  if (!dryRun && !report.conflicts.length) {
    for (const change of plan) {
      repo.apply(change);
      report.written++;
    }
  }
  report.ok = !report.conflicts.length && !(command === 'check' && plan.length);
  process.exitCode = report.ok ? 0 : 1;
  if (values.json) return console.log(JSON.stringify(report));
  for (const warning of report.warnings) console.error('warning  ' + warning);
  for (const { action, path } of report.changes) console.log(action.padEnd(8) + ' ' + path);
  for (const conflict of report.conflicts) console.error('conflict ' + conflict);
  if (report.conflicts.length) console.error('Conflicts found. No files written.');
  else if (!plan.length) console.log(command === 'check' ? 'In sync.' : 'No changes.');
  else if (command === 'check') console.error('Drift detected. Run skills-sync sync.');
  else if (dryRun) console.log('Preview only. No files written.');
  else console.log(`Applied ${report.written} change(s).`);
}

try {
  main();
} catch (error) {
  if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: error.message }));
  else console.error('skills-sync: ' + error.message);
  process.exitCode = 2;
}
