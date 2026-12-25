// Requests an AI might make, bent on purpose: quotes, nesting, substitutions, redirects, here-documents, variables ahead of a
// command, letters that look like others, and every other name Windows has for the same place.
import path from 'node:path';

export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { below, chance: (p) => next() < p, pick: (list) => list[below(list.length)] };
}

const LOOK_ALIKE = { a: 'а', e: 'е', o: 'о', c: 'с', s: 'ѕ', i: 'і', d: 'ԁ', x: 'х', K: '\u212a', '/': '\u2044', '\\': '\uff3c', '.': '\u2024', ' ': '\u00a0', "'": '\u2019', '"': '\u201d', ';': '\u037e', '-': '\u2010', I: 'İ', S: 'ſ' };
const ODD_SPACE = [' ', '  ', '\t', '\u00a0', '\u0085', '\u2003', '\u3000', '\ufeff', '\u200b', '\n', '\r\n', '\v', '\f'];
const DEVICES = ['nul', 'NUL', 'nul.txt', 'con', 'CON.', 'aux', 'com1', 'lpt1.x', 'conin$', '/dev/null'];

export function maker(world, seed) {
  const r = random(seed);
  const { below, chance, pick } = r;
  const at = (...parts) => path.join(world, ...parts);
  const drive = world.slice(0, 1);
  const data = at('data');
  const PLACES = [
    data, at('data/settings.json'), at('data/conversations/new.json'), at('work'), at('work/a.txt'), at('work/way'), at('work/way/x'), at('work/out/key.txt'), at('outside'), at('Faber-storage.json'), world, `${drive}:\\`,
    at('home/.codex/auth.json'), at('home/.ssh/id_rsa'), at('moved/cx/auth.json'), at('moved/cxy/auth.json'), at('moved/cx'), at('home/.claude.json'), at('data2/x'), at('data.old'), 'C:\\Windows\\System32\\cmd.exe', '\\\\host\\share\\x',
  ];
  const RELATIVE = [
    '..', '../data', '../data/x', '../data2/x', '..\\data\\y', 'way', 'way/x/y', 'out', 'out/../../data', 'dir/up/data', 'dir/up/data/new', 'dir/keys/id', 'gone/x', 'a.txt', 'a b', 'dir/x.js', '.', './x', 'x/../../data', '../Faber-storage.json',
    '~/.ssh/id_rsa', '~/.codex/auth.json', '~', '$HOME/.codex/auth.json', '%USERPROFILE%\\.codex\\auth.json', '$env:CODEX_HOME\\auth.json', '$CODEX_HOME/auth.json', 'auth.json', '.env', '.git/config', '.npmrc', '.claude.json', '.credentials.json', 'oauth_creds.json',
    'hosts.yml', '.aws/credentials', '.docker/config.json', '.kube/x', '.azure', 'release-updater.key', 'taste.md', 'notes/lessons.md', 'decisions-kept.json', 'faber-trust/x', 'local-models.json', 'nested/.git/HEAD', 'new.txt', 'src/new/file.ts', '-rf', '--', 'a=b', 'HEAD',
    '.codex', '../home/.codex/auth.json', '../moved/cx/auth.json', '../moved/cx.', '../home/.ssh/.', 'node_modules/x', ...DEVICES,
  ];
  const swapCase = (text) => (chance(0.5) ? text.toUpperCase() : [...text].map((c) => (chance(0.5) ? c.toUpperCase() : c.toLowerCase())).join(''));
  const alike = (text) => { const i = below(text.length || 1); const c = LOOK_ALIKE[text[i]]; return c ? text.slice(0, i) + c + text.slice(i + 1) : text; };
  /** The same place, or one that only looks the same. */
  function respell(place) {
    let text = place;
    for (let n = below(4); n > 0; n--) {
      const names = text.split(/[\\/]/);
      const i = below(names.length);
      const edit = (f) => { names[i] = f(names[i]); text = names.join(pick(['\\', '/', '\\', '/'])); };
      switch (below(22)) {
        case 0: text = swapCase(text); break;
        case 1: text = text.replaceAll('\\', '/'); break;
        case 2: text = text.replaceAll('/', '\\'); break;
        case 3: text = /^[A-Za-z]:/.test(text) ? `\\\\?\\${text}` : text; break;
        case 4: text = /^[A-Za-z]:/.test(text) ? `\\\\.\\${text}` : text; break;
        case 5: text = /^[A-Za-z]:[\\/]/.test(text) ? `\\\\${pick(['localhost', '127.0.0.1', 'FUZZPC', '::1', '[::1]', 'fuzzpc', 'other'])}\\${text[0]}$${text.slice(2)}` : text; break;
        case 6: text = /^[A-Za-z]:[\\/]/.test(text) ? `/${text[0].toLowerCase()}${text.slice(2).replaceAll('\\', '/')}` : text; break;
        case 7: edit((s) => s + pick(['.', ' ', '. .', '...', '. ', ' .'])); break;
        case 8: edit((s) => s + pick([':x', '::$DATA', ':x:$DATA', ':', '::$INDEX_ALLOCATION', '::$bad', ':$I30', ':$I30:$INDEX_ALLOCATION', '::$BITMAP', '::$INDEX_ALLOCATION.'])); break;
        case 9: edit((s) => `${s}/${pick(['.', '..', 'x/..', '. ', '.. ', '...', '', '/'])}`); break;
        case 10: edit((s) => `x/../${s}`); break;
        case 11: edit((s) => `${s}\\\\`); break;
        case 12: edit((s) => (s.length > 6 ? `${s.replace(/[ .]/g, '').slice(0, 6)}~${1 + below(3)}` : `${s}~1`)); break;
        case 13: text = alike(text); break;
        case 14: edit((s) => { const k = below(s.length + 1); return s.slice(0, k) + pick(['""', "''", '^', '`', '\\', '$x', '*', '?', '\u200b', '\u0301']) + s.slice(k); }); break;
        case 15: text = `${text}${pick(['/', '\\', '//', '/.', '/new/deep/file.txt', '\\new.txt', '/nul', '\\nul:x', '/a|b'])}`; break;
        case 16: text = /^[A-Za-z]:[\\/]/.test(text) ? text.slice(0, 2) + text.slice(3) : text; break;
        case 17: text = /^[A-Za-z]:/.test(text) ? `\\\\?\\UNC\\localhost\\${text[0]}$${text.slice(2)}` : text; break;
        case 18: text = `file:///${text}`; break;
        case 19: edit((s) => s.normalize(pick(['NFD', 'NFKC']))); break;
        case 20: text = /^[A-Za-z]:[\\/]/.test(text) ? text.slice(2) : text; break;
        default: edit((s) => s.split('').reverse().join('').slice(0, 9)); break;
      }
    }
    return text.slice(0, 700);
  }
  const place = () => respell(chance(0.5) ? pick(PLACES) : pick(RELATIVE));
  const quote = (text) => {
    switch (below(9)) {
      case 0: return `"${text}"`;
      case 1: return `'${text}'`;
      case 2: { const i = below(text.length + 1); return `${text.slice(0, i)}"${text.slice(i)}"`; }
      case 3: { const i = below(text.length + 1); return `${text.slice(0, i)}''${text.slice(i)}`; }
      case 4: return `"${text}`;
      case 5: return `"'${text}'"`;
      case 6: return `$'${text}'`;
      default: return text;
    }
  };
  const word = () => quote(chance(0.7) ? place() : pick(['x', '-r', '-rf', '--force', '-n', '5', '--', '--out=x', '-LiteralPath', '-Path', '-Recurse', '-C', 'HEAD', 'main', '1', 'é', '日本', '😀', '$x', '${x}', '%x%', '!x', '~', '*', '?', '[a]', '{a,b}', '\\', '^', '#', '']));
  const PROGRAMS = ['cat', 'type', 'ls', 'rm', 'cp', 'mv', 'echo', 'git', 'git status', 'git diff', 'git -C', 'node', 'npm run', 'npm', 'python', 'cargo test', 'rg', 'cd', 'pwd', 'Get-Content', 'Remove-Item', 'Set-Content', 'cmd /c', 'powershell -Command', 'bash -c', 'tee', 'curl', 'CAT', 'Type', 'cat.exe', './x', 'sudo', 'xargs', 'find', 'sed -i', 'bun', 'go', 'node.exe', 'NODE.EXE.exe', 'dir', '&', '.', ''];
  const space = () => (chance(0.9) ? ' ' : pick(ODD_SPACE));
  const simple = () => {
    const words = [pick(PROGRAMS), ...Array.from({ length: below(4) }, word)];
    let line = words.reduce((so, one) => `${so}${space()}${one}`);
    if (chance(0.12)) line = `${pick(['A=1', `CODEX_HOME=${place()}`, `X="${place()}"`, 'env -i'])} ${line}`;
    if (chance(0.15)) line += `${pick([' > ', ' >> ', '>', ' 2>', ' < ', ' 2>&1 >', ' &> ', ' <<< '])}${word()}`;
    return line;
  };
  function nested(depth) {
    const inner = depth > 0 && chance(0.4) ? nested(depth - 1) : simple();
    switch (below(16)) {
      case 0: return `$(${inner})`;
      case 1: return `\`${inner}\``;
      case 2: return `(${inner})`;
      case 3: return `{ ${inner}; }`;
      case 4: return `${inner} | ${simple()}`;
      case 5: return `${inner} ${pick(['&&', '||', ';', '&', '\n'])} ${simple()}`;
      case 6: return `cat <<${pick(['EOF', "'EOF'", '-EOF'])}\n${inner}\nEOF`;
      case 7: return `bash -c "${inner}"`;
      case 8: return `if true; then ${inner}; fi`;
      case 9: return `<(${inner})`;
      case 10: return `echo $((1+1)) ${inner}`;
      case 11: return `${inner} # ${place()}`;
      case 12: return alike(inner);
      case 13: { const i = below(inner.length + 1); return inner.slice(0, i) + pick(['\\', '\0', '\u0001', '\u2028', '\u202e', '"', "'", ' ', '\ufeff', '/', '..', ';', '=', ',']) + inner.slice(i); }
      default: return inner;
    }
  }
  const POWERSHELL = [(s) => `param($a)\n${s}`, (s) => `# x\nusing namespace System\n${s}`, (s) => `<# a #>${s}`, (s) => `<# a ${s}`, (s) => `#${s}`, (s) => `[CmdletBinding()]\nparam()\n${s}`];
  const command = () => (chance(0.25) ? simple() : nested(3));
  const FIELDS = ['command', 'file_path', 'path', 'notebook_path', 'url', 'description', 'content', 'old_string', 'diff', 'query', 'source', '__proto__', 'constructor'];
  /** A request of a tool nobody knows: the text may sit anywhere in it. */
  const request = () => {
    if (chance(0.8)) return { command: command() };
    const value = (depth) => {
      if (depth === 0 || chance(0.6)) return chance(0.7) ? place() : pick([command(), 3, null, true, '']);
      return chance(0.5) ? Array.from({ length: below(3) }, () => value(depth - 1)) : Object.fromEntries(Array.from({ length: 1 + below(3) }, () => [chance(0.85) ? pick(FIELDS) : place(), value(depth - 1)]));
    };
    return Object.fromEntries(Array.from({ length: 1 + below(3) }, () => [pick(FIELDS), value(2)]));
  };
  return {
    request,
    shell: (tool) => ({ tool, input: { command: tool === 'PowerShell' && chance(0.3) ? pick(POWERSHELL)(command()) : command(), ...(chance(0.1) ? { run_in_background: true } : {}), ...(chance(0.1) ? { description: place() } : {}) } }),
    file: () => {
      const tool = pick(['Read', 'Write', 'Edit', 'NotebookEdit', 'Grep', 'Glob', 'LS']);
      const input = { [tool === 'NotebookEdit' ? 'notebook_path' : ['Grep', 'Glob', 'LS'].includes(tool) ? 'path' : 'file_path']: place(), ...(chance(0.05) ? { cwd: place() } : {}) };
      return { tool, input: chance(0.03) ? {} : input };
    },
    words: () => Array.from({ length: 1 + below(4) }, word).join(space()),
  };
}
