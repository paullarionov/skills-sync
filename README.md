# skills-sync

Edit project instructions and skills in `.agents/`. Generate the files for Claude Code, Codex, Cursor and GitHub Copilot, then use `check` to catch drift in CI.

```mermaid
flowchart LR
  A[".agents/AGENTS.md<br/>.agents/skills/"] --> B["skills-sync"]
  B --> C["Claude Code<br/>CLAUDE.md + skill copies"]
  B --> D["Codex<br/>AGENTS.md"]
  B --> E["Cursor<br/>.mdc rules"]
  B --> F["Copilot<br/>copilot-instructions.md"]
```

## Quick start

With Node.js 22 or later, install the [v0.1.0 release](https://github.com/paullarionov/skills-sync/releases/tag/v0.1.0) in your project.

```sh
curl -fsSL -o skills-sync-0.1.0.tgz https://github.com/paullarionov/skills-sync/releases/download/v0.1.0/skills-sync-0.1.0.tgz &&
echo 'a1bea013ea9b42efc96b7a59b7dd3f10323f7eabfca8f83f14752786bcd66301  skills-sync-0.1.0.tgz' | shasum -a 256 -c - &&
npm install --save-dev ./skills-sync-0.1.0.tgz
npx skills-sync import --dry-run
```

If the preview looks right, run `npx skills-sync import`. For a new project, use `npx skills-sync init` instead. Review `.agents/AGENTS.md`, then run `npx skills-sync sync` and `npx skills-sync check`.

## Try the demo

From the repository root with Node.js 22 or later, run the following commands.

```sh
npm ci --ignore-scripts
npm run demo
```

The [demo](scripts/demo.js) copies the [storefront example](examples/store) to a temporary directory. It generates seven agent files and a manifest, changes one shipping rule and verifies that `check` fails. A second sync updates four instruction files and the manifest. The skill stays untouched.

```text
$ skills-sync check
update   .cursor/rules/skills-sync.mdc
update   .github/copilot-instructions.md
update   AGENTS.md
update   CLAUDE.md
update   .agents/.skills-sync.json
Drift detected. Run skills-sync sync.
```

## Use it in a repository

To run from this checkout, stay in the package directory and set the target explicitly. The CLI works locally and never runs skill scripts.

```sh
project=/absolute/path/to/your/project
node bin/skills-sync.js import --root "$project" --dry-run
node bin/skills-sync.js import --root "$project"
node bin/skills-sync.js sync --root "$project" --dry-run
node bin/skills-sync.js sync --root "$project"
node bin/skills-sync.js check --root "$project"
```

For a new project, use `init` in place of the two import commands. Edit `.agents/AGENTS.md` before the first sync. Add skills as needed. The [example skill](examples/store/.agents/skills/review-cart/SKILL.md) includes a separate checklist.

To install this local build as a dev dependency in another npm project, run the following from the package directory.

```sh
package_dir="$PWD"
npm pack
cd "$project"
npm install --save-dev "$package_dir/skills-sync-0.1.0.tgz"
npx skills-sync check
```

For shared CI, keep the tarball at a stable project-relative path accessible to other checkouts or install a published release when available. Run `npx skills-sync` without a command to sync. By default the target is the current directory.

## File layout

| Tool | Repository instructions | Skills |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/skills) | `CLAUDE.md` | Copies each bundle to `.claude/skills/<name>/` |
| [Codex](https://developers.openai.com/codex/guides/agents-md/) | `AGENTS.md` | Reads [`.agents/skills/` directly](https://developers.openai.com/codex/skills/) |
| [Cursor](https://cursor.com/docs/context/rules) | `.cursor/rules/skills-sync.mdc` with `alwaysApply: true` | Each `skills-sync-<name>.mdc` has the skill description and directs the agent to read the original file |
| [GitHub Copilot](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions) | `.github/copilot-instructions.md` | Uses [existing project skill directories](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills) |

Write portable instructions using repository-root paths. The CLI normalizes shared instructions to UTF-8 with LF endings. It does not interpret tool-specific directives or rewrite Markdown links. Tools that load multiple instruction paths may see the same guidance twice.

Each `.agents/skills/<name>/SKILL.md` needs YAML frontmatter, a matching `name`, a nonempty `description` and a Markdown body. Use up to 64 lowercase letters, digits and single internal hyphens for the directory name.

```md
---
name: review-cart
description: Review changes to discounts, shipping or cart totals.
---

Compare the displayed total with the amount sent to the payment provider.
```

Supporting files are copied byte for byte, including binary assets and executable scripts. Review the whole directory before syncing. Hidden files inside a skill are included except for `.git` and `.DS_Store`. The copier also skips `node_modules`. Symlinks on managed paths are rejected. Only use trusted repositories and review imported instructions before enabling them in an agent.

## Import and resolve conflicts

`import` reads top-level `AGENTS.md`, `CLAUDE.md`, Copilot instructions, and always-on `.mdc` files directly under `.cursor/rules/`. It joins those Cursor rules in filename order and leaves scoped and manual rules in place. It searches `.claude/skills/`, `.github/skills/`, `.cursor/skills/` and `.codex/skills/` for portable bundles. Nested project instructions and user-level settings stay outside the import.

- Identical documents collapse into one source. Differences in line endings or outer whitespace are ignored for this comparison. Skills are compared as whole bundles, including supporting files.
- If candidates disagree, the report lists each conflicting target and the agents involved. No files are written. Use `import --prefer claude` to choose Claude for conflicts where it has a candidate. Other choices are `codex`, `copilot`, `cursor` and `source`.
- Import never replaces existing canonical files. Use `--prefer source` to keep them or merge changes by hand. Unchanged generated copies are skipped so a deleted skill stays deleted.
- Import leaves originals in place. Review any duplicate custom rules or legacy skill folders after migration. Run `sync --dry-run` and review divergent outputs before using `sync --force` to replace them.

## Check for drift

Commit `.agents/`, including `.agents/.skills-sync.json`, along with the outputs. The manifest holds SHA-256 fingerprints of generated files and executable flags. An unchanged tracked file can be updated or removed when its source changes. The CLI leaves unrelated files alone. Local edits and different unmanaged files block the entire plan. Even `--force` refuses to prune a modified obsolete file. Each replacement uses a temporary file and rename. An I/O failure during a batch can leave some files updated, so rerun `check` after fixing the error.

Add the following steps after checkout and Node setup in a project with the package installed as a locked dev dependency.

```yaml
- run: npm ci --ignore-scripts
- run: npx --no -- skills-sync check
```

| Exit code | Meaning |
| --- | --- |
| 0 | Success, including a conflict-free preview |
| 1 | Drift during `check` or unresolved conflicts |
| 2 | Invalid input, usage or filesystem error |

Every command accepts `--root DIR`, `--dry-run` and `--json`. A JSON report includes planned changes, warnings, conflicts and the number of files written. Use `--help` for the full command list.

Warnings flag a generated `CLAUDE.md` longer than 200 lines and suggest hooks for some test, commit or agent-limit rules. These are line-based heuristics. They skip fenced code blocks and never change the exit status.

## Development

```sh
npm ci --ignore-scripts
npm test
npm run check
npm run demo
npm run test:package
```

The integration suite runs in temporary directories. The [CI workflow](.github/workflows/skills-sync.yml) also checks the committed example and installs the tarball in a clean consumer project. See the [changelog](CHANGELOG.md) and [MIT license](LICENSE).
