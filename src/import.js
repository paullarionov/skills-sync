import { asText, file } from './files.js';
import { frontmatter, instructions, skills, source } from './source.js';
import { change, readState } from './sync.js';

function cursorInstructions(repo, warnings, known) {
  const parts = [];
  for (const entry of repo.list('.cursor/rules')) {
    if (!entry.name.endsWith('.mdc')) continue;
    const name = '.cursor/rules/' + entry.name;
    const input = repo.read(name);
    if (known.get(name) === input.digest) continue;
    const text = asText(input, name);
    if (text.startsWith('---')) {
      const { meta, body } = frontmatter(text, name);
      if (meta.alwaysApply === true) {
        parts.push(body.trim());
        continue;
      }
    }
    warnings.push(`Skipping ${name} because it is not an always-on rule. Its scope stays local to Cursor.`);
  }
  return parts.filter(Boolean).join('\n\n');
}

// Select a complete candidate. Never mix a skill's instructions with another version's scripts.
function choose(target, candidates, prefer, report) {
  if (!candidates.length) return;
  if (candidates.every(c => c.key === candidates[0].key)) return candidates[0];
  const options = candidates.map(c => `${c.agent} (${c.path})`).join(', ');
  const preferred = candidates.find(c => c.agent === prefer);
  const existing = candidates.find(c => c.agent === 'source');
  if (preferred && (!existing || preferred.key === existing.key)) {
    report.warnings.push(`${target} differs across ${options}. Keeping ${prefer}.`);
    return preferred;
  }
  const hint = existing ? 'Review the canonical copy or use --prefer source.' : 'Use --prefer with one of these agents.';
  report.conflicts.push(`${target} differs across ${options}. ${hint}`);
}

function skillKey(files) {
  return JSON.stringify([...files].map(([name, entry]) => [name, entry.digest]));
}

export function importSources(repo, report, prefer) {
  const { known } = readState(repo);
  const changes = [];
  const docs = [];
  const bySkill = new Map();
  const agents = { source, ...instructions };
  for (const [agent, name] of Object.entries(agents)) {
    let text;
    if (agent === 'cursor') {
      text = cursorInstructions(repo, report.warnings, known);
    } else {
      const entry = repo.read(name);
      if (entry && entry.digest !== known.get(name)) text = asText(entry, name);
    }
    const path = agent === 'cursor' ? '.cursor/rules/*.mdc' : name;
    if (text?.trim()) docs.push({ agent, path, text, key: text.trim() });

    const base = { source: '.agents', copilot: '.github' }[agent] ?? '.' + agent;
    for (const [id, skill] of skills(repo, base + '/skills', report.warnings, agent === 'source')) {
      if (agent === 'claude') {
        const prefix = '.claude/skills/' + id + '/';
        const tracked = [...known.keys()].filter(path => path.startsWith(prefix));
        if (tracked.length === skill.files.size &&
          tracked.every(path => known.get(path) === skill.files.get(path.slice(prefix.length))?.digest)) continue;
      }
      if (!bySkill.has(id)) bySkill.set(id, []);
      bySkill.get(id).push({ agent, path: base + '/skills/' + id, files: skill.files, key: skillKey(skill.files) });
    }
  }

  if (!docs.length && !bySkill.size) {
    throw new Error(['No shared instructions or skills found to import.', ...report.warnings].join(' '));
  }
  const selected = choose(source, docs, prefer, report);
  if (!repo.read(source)) {
    if (selected) changes.push(change(source, undefined, file(selected.text)));
    else if (!docs.length) {
      report.warnings.push(`No shared instructions found. Creating a heading in ${source}.`);
      changes.push(change(source, undefined, file('# Project instructions\n')));
    }
  } else if (!docs.some(doc => doc.agent === 'source')) {
    report.conflicts.push(`${source} is empty. Fill it in or move it aside before importing.`);
  }
  for (const [id, candidates] of bySkill) {
    const folder = '.agents/skills/' + id;
    const skill = choose(folder, candidates, prefer, report);
    if (!skill || candidates.some(c => c.agent === 'source')) continue;
    for (const [relative, entry] of skill.files) {
      const name = folder + '/' + relative;
      if (repo.read(name)) report.conflicts.push(`${name} already exists`);
      else changes.push(change(name, undefined, entry));
    }
  }
  return changes;
}
