import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

export function file(data, executable = false) {
  const bytes = Buffer.from(data);
  const digest = createHash('sha256').update(executable ? 'x' : '-').update(bytes).digest('hex');
  return { bytes, executable, digest };
}

export function asText(entry, name) {
  const text = entry.bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text).equals(entry.bytes)) {
    throw new Error(`${name} must be UTF-8 text`);
  }
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function validatePart(part) {
  if (!part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part)
    || /[. ]$/.test(part) || part.toLowerCase() === '.git') {
    throw new Error(`Unsafe path component ${JSON.stringify(part)}`);
  }
}

// Check every ancestor, including the final component, before reading or writing.
export function repository(directory) {
  const root = fs.realpathSync(directory);
  if (!fs.statSync(root).isDirectory()) throw new Error('Expected a directory for --root');

  function inspect(name, folder = false) {
    const parts = name.split('/');
    parts.forEach(validatePart);
    let absolute = root;
    let stat;
    for (const [index, part] of parts.entries()) {
      absolute = path.join(absolute, part);
      stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
      if (!stat) return;
      if (stat.isSymbolicLink()) throw new Error(`Refusing symlink at ${absolute}`);
      const directory = folder || index < parts.length - 1;
      if (directory ? !stat.isDirectory() : !stat.isFile()) {
        throw new Error(`Expected a ${directory ? 'directory' : 'regular file'} at ${absolute}`);
      }
    }
    return stat;
  }

  function read(name) {
    const stat = inspect(name);
    if (stat) return file(fs.readFileSync(path.join(root, name)), Boolean(stat.mode & 0o111));
  }

  function list(name) {
    if (!inspect(name, true)) return [];
    return fs.readdirSync(path.join(root, name), { withFileTypes: true })
      .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  }

  function tree(folder) {
    const result = new Map();
    function visit(prefix) {
      for (const entry of list(folder + prefix)) {
        if (['.DS_Store', '.git', 'node_modules'].includes(entry.name)) continue;
        const suffix = prefix + '/' + entry.name;
        if (entry.isDirectory()) visit(suffix);
        else result.set(suffix.slice(1), read(folder + suffix));
      }
    }
    visit('');
    return result;
  }

  function apply({ name, before, after }) {
    if (read(name)?.digest !== before?.digest) throw new Error(`${name} changed during sync`);
    const destination = path.join(root, name);
    if (!after) {
      fs.unlinkSync(destination);
      return;
    }
    const parent = path.dirname(destination);
    fs.mkdirSync(parent, { recursive: true });
    const temp = path.join(parent, '.skills-sync-' + randomUUID());
    try {
      fs.writeFileSync(temp, after.bytes, { flag: 'wx', mode: after.executable ? 0o755 : 0o644 });
      fs.renameSync(temp, destination);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  return { read, list, tree, apply };
}
