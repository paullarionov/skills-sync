import { asText, file } from './files.js';
import { generate, instructions } from './source.js';

const manifest = '.agents/.skills-sync.json';

function outputPath(name) {
  return Object.values(instructions).includes(name)
    || /^\.cursor\/rules\/skills-sync-[a-z0-9-]+\.mdc$/.test(name)
    || /^\.claude\/skills\/[a-z0-9-]+\/.+$/.test(name);
}

export function readState(repo) {
  const entry = repo.read(manifest);
  const known = new Map();
  if (entry) {
    const data = JSON.parse(asText(entry, manifest));
    if (data?.version !== 1 || !data.files || typeof data.files !== 'object' || Array.isArray(data.files)) {
      throw new Error(`Invalid format in ${manifest}`);
    }
    for (const [name, digest] of Object.entries(data.files)) {
      if (!outputPath(name) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) {
        throw new Error(`Invalid record in ${manifest} for ${name}`);
      }
      known.set(name, digest);
    }
  }
  return { entry, known };
}

export function change(name, before, after) {
  return { name, before, after, action: !after ? 'remove' : before ? 'update' : 'create' };
}

export function sync(repo, report, force) {
  const outputs = generate(repo, report.warnings);
  const { entry, known } = readState(repo);
  const changes = [];
  const files = {};
  const paths = [...new Set([...outputs.keys(), ...known.keys()])].sort();
  const unique = new Set();
  for (const name of paths) {
    const key = name.normalize('NFC').toLowerCase();
    if (unique.has(key)) throw new Error(`Case or Unicode path collision at ${name}`);
    unique.add(key);
    const before = repo.read(name);
    const after = outputs.get(name);
    if (after) files[name] = after.digest;
    if (before?.digest === after?.digest) continue;
    if (before && before.digest !== known.get(name) && !(force && after)) {
      const reason = known.has(name) ? 'locally modified' : 'unmanaged';
      const hint = after ? 'Review it, then use sync --force to replace it.' : 'Move it aside before pruning.';
      report.conflicts.push(`${name} is ${reason}. ${hint}`);
    }
    changes.push(change(name, before, after));
  }
  const state = file(JSON.stringify({ version: 1, files }, null, 2) + '\n');
  if (state.digest !== entry?.digest) changes.push(change(manifest, entry, state));
  return changes;
}
