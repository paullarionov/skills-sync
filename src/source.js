import { parse } from 'yaml';
import { asText, file } from './files.js';

export const source = '.agents/AGENTS.md';
export const instructions = {
  codex: 'AGENTS.md',
  claude: 'CLAUDE.md',
  copilot: '.github/copilot-instructions.md',
  cursor: '.cursor/rules/skills-sync.mdc',
};
export const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function frontmatter(text, name) {
  const match = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text);
  if (!match || match.index !== 0) throw new Error(`${name} needs YAML frontmatter`);
  try {
    const meta = parse(match[1], { maxAliasCount: 0 });
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error('expected a mapping');
    return { meta, body: text.slice(match[0].length) };
  } catch (error) {
    throw new Error(`${name} has invalid YAML. ${error.message}`);
  }
}

export function skills(repo, base, warnings, strict = false) {
  const result = new Map();
  for (const entry of repo.list(base)) {
    const id = entry.name;
    const directory = base + '/' + id;
    if (entry.isSymbolicLink()) throw new Error(`Refusing symlink at ${directory}`);
    if (!entry.isDirectory() || id.startsWith('.')) continue;
    const name = directory + '/SKILL.md';
    if (!repo.read(name)) {
      if (!repo.list(directory).length) continue;
      if (strict) throw new Error(`Missing ${name}`);
      warnings.push(`Skipping ${directory} without SKILL.md`);
      continue;
    }
    if (id.length > 64 || !skillName.test(id)) throw new Error(`Invalid skill directory ${directory}`);
    const files = repo.tree(directory);
    const { meta, body } = frontmatter(asText(files.get('SKILL.md'), name), name);
    if (meta.name !== id) throw new Error(`${name} must declare name "${id}"`);
    if (typeof meta.description !== 'string' || !meta.description.trim()) {
      throw new Error(`${name} needs a description`);
    }
    if (!body.trim()) throw new Error(`${name} needs instructions after the frontmatter`);
    result.set(id, { files, description: meta.description.trim() });
  }
  return result;
}

export function advise(text, warnings) {
  const lines = text.replace(/\n$/, '').split('\n');
  if (lines.length > 200) {
    warnings.push(`CLAUDE.md has ${lines.length} lines (over 200). Move task-specific guidance into skills.`);
  }
  const checks = [
    [/\b(?:run|execute|pass|check|verify|must|always|before)\b.*\b(?:tests?|type[- ]?checks?|lint|tsc|pytest|vitest)\b/i, 'a test or lint check before completion'],
    [/\b(?:never|avoid|do not|don.t|block)\b.*\b(?:commit|push|stage)\b/i, 'a pre-commit or pre-push check'],
    [/\b(?:limit|maximum|at most|no more than)\b.*\b(?:subagents?|tool calls?)\b/i, 'a tool-use limit'],
    [/(?:запускай|запустить|проверяй|перед).*(?:тест|линт|типов)/i, 'a test or lint check before completion'],
  ];
  let fence;
  for (const [index, line] of lines.entries()) {
    const marker = line.trimStart().match(/^```+|^~~~+/)?.[0];
    if (marker && !fence) { fence = marker; continue; }
    if (fence) {
      if (marker?.startsWith(fence)) fence = undefined;
      continue;
    }
    const check = checks.find(([pattern]) => pattern.test(line));
    if (check) warnings.push(`${source}:${index + 1} could use ${check[1]}. Consider a hook (claude-code-rules-to-checks).`);
  }
}

export function generate(repo, warnings) {
  const input = repo.read(source);
  if (!input) throw new Error(`Missing ${source}. Run skills-sync init or import first.`);
  const text = asText(input, source);
  if (!text.trim()) throw new Error(`${source} is empty`);
  advise(text, warnings);
  const outputs = new Map();
  for (const [agent, name] of Object.entries(instructions)) {
    const header = agent === 'cursor' ? '---\nalwaysApply: true\n---\n\n' : '';
    outputs.set(name, file(header + text));
  }
  for (const [id, skill] of skills(repo, '.agents/skills', warnings, true)) {
    for (const [relative, entry] of skill.files) {
      outputs.set(`.claude/skills/${id}/${relative}`, entry);
    }
    const rule = `---
description: ${JSON.stringify(skill.description)}
alwaysApply: false
---

Read and follow [${id}](.agents/skills/${id}/SKILL.md) from the repository root.
Resolve supporting files relative to that skill directory.
`;
    outputs.set(`.cursor/rules/skills-sync-${id}.mdc`, file(rule));
  }
  return outputs;
}
