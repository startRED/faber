// What a shell command does, read from its own words, so a step says "Ran the tests" or "Read settings.json" instead of the
// line the AI typed. It only ever names what it recognises: a command it does not know stays "Ran a command" with its text,
// and the whole line is always one click away.

export type CommandKind =
  | 'push' | 'commit' | 'install' | 'test' | 'build' | 'check' | 'start' | 'command' | 'delete' | 'script' | 'edit' | 'versions'
  | 'stop' | 'files' | 'web' | 'github' | 'changes' | 'search' | 'read' | 'list' | 'wait';

/** Several commands in one line read as the one that matters most, in this order; what else it changed is said after it. */
const ORDER: CommandKind[] = [
  'push', 'commit', 'install', 'test', 'build', 'check', 'start', 'command', 'delete', 'script', 'edit', 'versions', 'stop', 'files', 'web',
  'github', 'changes', 'search', 'read', 'list', 'wait',
];
/** What a person would want to know the line did besides its main work, said in words. */
const CHANGES = new Set<CommandKind>(['push', 'commit', 'install', 'delete', 'edit']);
/** What only its own text says well: it is quoted beside the main work, so a publish never hides behind the tests. */
const QUOTED = new Set<CommandKind>(['command', 'start', 'script', 'versions', 'stop', 'web']);
/** What changes nothing. After a pipe these only filter what came before them. */
const LOOKS = new Set<CommandKind>(['github', 'changes', 'search', 'read', 'list', 'wait']);

export interface CommandRead {
  kind: CommandKind;
  /** What it acted on: file names, the words searched, a site, or the command's own text. */
  target: string;
  /** Other changes the same line made. */
  also: CommandKind[];
  /** Other commands of the same line that only their own text tells. */
  more: string[];
}

interface Words {
  words: string[];
  /** It reads what the command before it printed. */
  piped: boolean;
}

/** One line's commands, each as its words. Comments, and the text a command is fed (`<<EOF`), are not commands. */
function commandsOf(line: string): Words[] {
  const power = /(?:^|[\s;|({&])(?:add|clear|copy|expand|foreach|get|invoke|move|new|out|remove|resolve|select|set|sort|start|stop|test|where|write)-[a-z]+\b/i.test(line);
  const text = line
    // A commit's words, written as `-m "$(cat <<'EOF' … EOF)"` or `-m @' … '@`, are its words.
    .replace(/\$\(cat <<-?\s*(['"]?)(\w+)\1\n([\s\S]*?)\n[ \t]*\2\s*\)/g, (_, _q, _end, body: string) => body.replace(/["\\]/g, "'"))
    .replace(/@(['"])\n([\s\S]*?)\n\1@/g, (_, _q, body: string) => `'${body.replace(/'/g, '’')}'`)
    .replace(/(?<!<)<<(?!<)-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?(?:\n[ \t]*\2(?=\s|$)|$)/g, '$3');
  const out: Words[] = [];
  let words: string[] = [];
  let word = '';
  let has = false;
  let quote = '';
  let piped = false;
  const endWord = () => {
    if (has) words.push(word);
    word = '';
    has = false;
  };
  const end = (pipe: boolean) => {
    endWord();
    if (words.length) out.push({ words, piped });
    words = [];
    piped = pipe;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1] ?? '\n';
    if (quote) {
      if (c === quote) quote = '';
      else if (quote === '"' && (power ? c === '`' : c === '\\' && (next === '"' || next === '\\'))) word += text[++i] ?? '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (c === '#' && !has) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === (power ? '`' : '\\') && next === '\n') i++;
    else if (c === '\\' && !power && /["';&|]/.test(next)) {
      word += text[++i];
      has = true;
    } else if (c === '&' && (text[i - 1] === '>' || next === '>')) {
      word += c;
      has = true;
    } else if (c === '\n' || c === ';') end(false);
    else if (c === '&' || c === '|') {
      const double = next === c;
      if (double) i++;
      end(c === '|' && !double);
    } else if ((c === '{' || c === '}') && !has && (/\s/.test(next) || (c === '}' && /[;|&)}]/.test(next)))) end(piped);
    else if (c === '(' && !has) continue;
    else if (c === ')' && !word.includes('(')) {
      endWord();
      // `(Get-Content a.txt).Count`: the part after it only picks from the answer.
      while (/[.\w]/.test(text[i + 1] ?? '')) i++;
    } else if (/\s/.test(c)) endWord();
    else {
      word += c;
      has = true;
    }
  }
  end(false);
  return out;
}

const NOTHING = new Set([
  'cd', 'pushd', 'popd', 'export', 'set', 'unset', 'echo', 'printf', 'true', 'false', ':', 'pwd', 'source', '.', 'trap', 'done', 'fi', 'esac', 'for', 'case', 'exit', 'return',
  'break', 'continue', 'wait', 'clear', 'shopt', 'local', 'declare', 'which', 'where', 'command', 'type', 'test', '[', '[[', 'date', 'whoami', 'hash', 'read', 'seq', 'yes',
  'basename', 'dirname', 'realpath', 'uname', 'hostname', 'foreach', 'function', 'param', 'throw', 'write-host', 'write-output', 'set-location', 'push-location', 'pop-location',
  'test-path', 'resolve-path', 'join-path', 'split-path', 'get-date', 'get-location', 'get-command',
  // These only shape what another command printed.
  'tr', 'column', 'fold', 'rev', 'paste', 'base64', 'json.tool', 'where-object', '?', 'foreach-object', '%', 'select-object', 'select', 'sort-object', 'group-object', 'measure-object',
  'format-table', 'ft', 'format-list', 'fl', 'out-string', 'out-null', 'out-host', 'convertfrom-json', 'convertto-json',
]);
const LEADS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', 'time', 'nohup', 'env', 'sudo', 'exec', 'xargs', 'call', 'try', 'catch', 'finally']);
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'bat', 'wc', 'od', 'xxd', 'strings', 'stat', 'file', 'diff', 'cut', 'sort', 'uniq', 'nl', 'gc', 'get-content', 'readlink', 'md5sum', 'sha256sum']);
const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'findstr', 'select-string']);
const LISTERS = new Set(['ls', 'dir', 'tree', 'find', 'fd', 'du', 'df', 'get-childitem', 'gci', 'tasklist', 'ps', 'get-process']);
const MOVERS = new Set(['cp', 'mv', 'mkdir', 'touch', 'ln', 'rsync', 'robocopy', 'copy', 'move', 'xcopy', 'tar', 'zip', 'unzip', 'chmod', 'new-item', 'copy-item', 'move-item', 'expand-archive', 'compress-archive']);
const DELETERS = new Set(['rm', 'del', 'rmdir', 'unlink', 'remove-item', 'erase', 'rd']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'pwsh', 'powershell']);
const RUNNERS = new Set(['python', 'python3', 'py', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'bash', 'sh', 'zsh', 'pwsh', 'powershell', 'tsx', 'ts-node']);
const PACKAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'uv', 'cargo', 'winget', 'choco', 'scoop', 'brew', 'apt', 'apt-get', 'gem', 'go', 'dotnet', 'composer', 'poetry']);

const nameOf = (word: string) => (word.split(/[\\/]+/).pop() ?? word).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
const fileName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]+/).pop() ?? path;
/** PowerShell's options whose next word is a value, never a file. */
const VALUED = /^-(?:value|encoding|itemtype|totalcount|tail|erroraction|ea|delimiter|context|exclude|depth)$/i;
const plainArgs = (args: string[]) => args.filter((arg, i) => !arg.startsWith('-') && !VALUED.test(args[i - 1] ?? '') && !/^(?:\d?>|&>|<)/.test(arg) && !/^(?:\d?>>?|&>|<|<<<)$/.test(args[i - 1] ?? ''));
/** Files as their names, two of them and how many more. */
function files(args: string[]): string {
  const names = [...new Set(args.filter((arg) => !/^\/dev\/null$|^nul$|^\$_/i.test(arg)).map(fileName).filter(Boolean))];
  return names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '');
}

/** The command without the package runner that finds it: `npx vitest` and `python -m pytest` run Vitest and pytest. */
function withoutRunner(name: string, args: string[]): string[] {
  const rest = name === 'npx' || name === 'bunx' || name === 'uvx' ? args
    : (name === 'pnpm' || name === 'yarn' || name === 'npm') && /^(?:exec|dlx|x)$/.test(args[0] ?? '') ? args.slice(1)
      : (name === 'uv' || name === 'poetry' || name === 'pipenv') && args[0] === 'run' ? args.slice(1)
        : name === 'bundle' && args[0] === 'exec' ? args.slice(1)
          : /^(?:python3?|py)$/.test(name) && args[0] === '-m' ? args.slice(1)
            : undefined;
  if (!rest) return [name, ...args];
  const at = rest.findIndex((arg, i) => !arg.startsWith('-') && !/^(?:-p|--package)$/.test(rest[i - 1] ?? ''));
  return at < 0 ? [name, ...args] : [nameOf(rest[at]!.replace(/(?<=.)@[^/]*$/, '')), ...rest.slice(at + 1)];
}

const TESTERS = new Set(['vitest', 'jest', 'pytest', 'mocha', 'ava', 'phpunit', 'rspec', 'nextest', 'unittest', 'ctest']);
const CHECKERS = new Set(['eslint', 'oxlint', 'tsc', 'vue-tsc', 'svelte-check', 'ruff', 'mypy', 'pyright', 'flake8', 'stylelint', 'biome', 'black', 'rustfmt', 'prettier', 'gofmt']);
/** GitHub's own command only reads with these; anything else it does changes something there. */
const GITHUB_READS = /^(?:list|view|status|checks|diff|watch|download|browse|search|--version)$/;

interface Part { kind: CommandKind; target: string; text: string }

function readOne(all: string[]): Part | undefined {
  let words = [...all];
  while (words.length) {
    const first = words[0]!;
    if (LEADS.has(first.toLowerCase())) {
      words.shift();
      while (words[0]?.startsWith('-')) if (/^-[nIPLdsu]$/.test(words.shift()!)) words.shift();
    } else if (/^[A-Za-z_]\w*=\$\(./.test(first)) words[0] = first.replace(/^\w+=\$\(/, '');
    else if (/^(?:[A-Za-z_]\w*|\$env:\w+)\+?=/.test(first)) words.shift();
    else if (/^\$[\w:]+$/.test(first) && words[1] === '=') words = words.slice(2);
    else if (first === 'timeout') words = words.slice(2);
    else break;
  }
  if (!words.length || /^\$_/.test(words[0]!) || (words.length === 1 && /^\$/.test(words[0]!))) return undefined;
  const own = nameOf(words[0]!);
  // A program is shown as it was written, without its folder.
  const shown = [(words[0]!.split(/[\\/]+/).pop() ?? own).replace(/\.(?:exe|cmd|bat)$/i, ''), ...words.slice(1).filter((arg, i, rest) => !/^(?:\d?>|&>)/.test(arg) && !/^(?:\d?>>?|&>)$/.test(rest[i - 1] ?? ''))].join(' ');
  const [name, ...args] = withoutRunner(own, words.slice(1)) as [string, ...string[]];
  if (PACKAGERS.has(name)) while (/^(?:--prefix|--cwd|--dir|--filter|--workspace|-C|-w|-F)$/.test(args[0] ?? '')) args.splice(0, 2);
  const line = [name, ...args].join(' ');
  const plain = plainArgs(args);
  const said = (kind: CommandKind, target = shown): Part => ({ kind, target, text: shown });
  // Printing into a file writes that file.
  if (['cat', 'echo', 'printf'].includes(name)) {
    const into = args.findIndex((arg) => /^>>?$/.test(arg));
    const file = into >= 0 ? args[into + 1] : args.map((arg) => /^>>?([^&>].*)$/.exec(arg)?.[1]).find(Boolean);
    if (file && !/^(?:\/dev\/null|\$null)$/.test(file)) return said('edit', fileName(file));
  }
  if (NOTHING.has(name)) return undefined;
  if (name === 'sleep' || name === 'start-sleep') return said('wait', plainArgs(args)[0]?.replace(/^[\d.]+$/, '$& s') ?? '');
  if (name === 'gh') {
    const rest = /^(?:-R|--repo)$/.test(args[0] ?? '') ? args.slice(2) : args;
    const writes = rest[0] === 'api' ? rest.some((arg, i) => /^(?:-f|-F|--field|--raw-field|--input)$/.test(arg) || (/^(?:-X|--method)$/.test(arg) && !/^get$/i.test(rest[i + 1] ?? ''))) : !GITHUB_READS.test(rest[0] ?? '') && !GITHUB_READS.test(rest[1] ?? '');
    return writes ? said('command') : said('github', rest.slice(0, 2).join(' '));
  }
  if (name === 'git') {
    let rest = args;
    while (rest[0]?.startsWith('-')) rest = rest.slice(/^-[cC]$/.test(rest[0]) ? 2 : 1);
    const verb = rest[0] ?? '';
    if (verb === 'push') return said('push', '');
    if (verb === 'commit') {
      const words = rest.findIndex((arg) => /^(?:-\w*m|--message)$/.test(arg));
      return said('commit', words < 0 ? '' : (rest[words + 1] ?? '').split('\n')[0]!);
    }
    if (verb === 'add' || !verb) return undefined;
    if (verb === 'grep') return said('search', plainArgs(rest.slice(1))[0] ?? '');
    if (verb === 'clean' || verb === 'rm') return said('delete', files(plainArgs(rest.slice(1))));
    if (['status', 'diff', 'log', 'show', 'blame', 'rev-parse', 'ls-files', 'describe', 'rev-list', 'merge-base', 'reflog', 'shortlog', 'cat-file', 'merge-tree'].includes(verb)) return said('changes', '');
    // Asking what is new; with these it also deletes or moves names of the person's own.
    if (verb === 'fetch' && !rest.some((arg) => /^(?:-p|-P|-f|--prune.*|--force)$/.test(arg) || arg.includes(':'))) return said('changes', '');
    const what = plainArgs(rest.slice(1));
    if ((verb === 'remote' && /^(?:|show|get-url)$/.test(what[0] ?? '')) || (verb === 'config' && what.length < 2) || (/^(?:worktree|stash)$/.test(verb) && what[0] === 'list')) return said('changes', '');
    return said('versions', `git ${rest.join(' ')}`);
  }
  if (DELETERS.has(name)) return said('delete', files(plain));
  if (name === 'find' || name === 'fd') {
    const named = args[args.findIndex((arg) => /^-i?name$/.test(arg)) + 1];
    const where = files(args.some((arg) => /^-i?name$/.test(arg)) && named ? [named] : plain.slice(0, 1).filter((arg) => arg !== '.'));
    if (args.includes('-delete')) return said('delete', where);
    const run = args.findIndex((arg) => /^(?:-exec|-execdir|-ok|-x|-X|--exec|--exec-batch)$/.test(arg));
    const done = run < 0 ? undefined : readOne(args.slice(run + 1).filter((arg) => !/^(?:\{\}|\+|;|\\)$/.test(arg)));
    if (done && !LOOKS.has(done.kind)) return said(done.kind, where);
    return said('list', where);
  }
  if (name === 'sed' || name === 'perl') {
    if (args.some((arg) => /^-\w*i|^--in-place/.test(arg))) return said('edit', files(plain.slice(1)));
    if (name === 'sed') return said('read', files(plain.slice(1)));
  }
  if (name === 'awk' || name === 'jq') return said('read', files(plain.slice(1)));
  if (READERS.has(name)) return said('read', files(plain.filter((arg) => !/^\d+$/.test(arg))));
  if (SEARCHERS.has(name)) {
    const asked = args.findIndex((arg) => /^(?:-e|--regexp|-pattern)$/i.test(arg));
    return said('search', (asked >= 0 ? args[asked + 1] : args.find((arg, i) => plain.includes(arg) && !/^(?:-[ABCmgtTj]|--(?:glob|type|max-count|context|include|exclude))$/.test(args[i - 1] ?? ''))) ?? '');
  }
  if (LISTERS.has(name)) return said('list', files(plain.slice(0, 1).filter((arg) => arg !== '.')));
  if (MOVERS.has(name)) return said('files', files(plain));
  if (name === 'tee' || name === 'set-content' || name === 'out-file' || name === 'add-content' || name === 'patch') return said('edit', files(plain));
  const asked = plain[name === 'uv' && plain[0] === 'pip' ? 1 : 0] ?? '';
  if ((PACKAGERS.has(name) && /^(?:i|ci|install|add|sync|restore)$/.test(asked)) || (name === 'playwright' && asked === 'install')) return said('install', files(plain.slice(1)));
  // A project's own command, by the name the project gave it.
  const script = /^(?:npm|pnpm|yarn|bun)(?: run| run-script)? (\S+)/.exec(line)?.[1] ?? '';
  if (TESTERS.has(name) || (name === 'playwright' && asked === 'test') || /^(?:test|t)(?::|$)/.test(script) || /^(?:cargo|node \S*cargo\.mjs)(?: \+\S+)? (?:t|test|nextest)\b/.test(line) || /^(?:go|dotnet|mvn|gradle|make|deno) test\b/.test(line) || /^node (?:\S+ )*--test\b/.test(line)) return said('test');
  if ((CHECKERS.has(name) && args.some((arg) => /^(?:--fix|--write|-w|format)$/.test(arg)) && !args.includes('--check')) || (/^cargo(?: \+\S+)? fmt\b/.test(line) && !args.includes('--check'))) return said('edit', '');
  if (CHECKERS.has(name) || /^(?:lint|typecheck|type-check|check)(?::|$)/.test(script) || /^(?:cargo|node \S*cargo\.mjs)(?: \+\S+)? (?:clippy|fmt)\b/.test(line)) return said('check');
  if (/^(?:dev|start|serve|preview)(?::|$)/.test(script) || /^(?:cargo|dotnet|flask|go) run\b/.test(line) || /^(?:next|astro|tauri|nuxt) dev\b/.test(line) || ['serve', 'http-server', 'http.server', 'uvicorn'].includes(name) || (name === 'vite' && asked !== 'build')) return said('start');
  if (/^build(?::|$)/.test(script) || /^(?:cargo|node \S*cargo\.mjs|go|dotnet|docker|tauri|vite|next|astro) (?:build|b|check|c)\b/.test(line) || ['make', 'cmake', 'ninja', 'gcc', 'g++', 'clang', 'rustc', 'msbuild', 'gradle', 'mvn'].includes(name)) return said('build');
  if (['curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm'].includes(name)) return said('web', (/https?:\/\/([^/\s"'?#]+)/.exec(line) ?? /\b((?:localhost|127\.0\.0\.1)(?::\d+)?)/.exec(line))?.[1] ?? '');
  if (['kill', 'pkill', 'killall', 'taskkill', 'stop-process'].includes(name)) return said('stop', '');
  if (RUNNERS.has(name)) return said('script', plain[0] && /\.\w{1,5}$/.test(plain[0]) ? fileName(plain[0]) : '');
  // A piece of an expression (`$_.Length)) }`) is no program: the step says a command ran, and the whole line is a click away.
  return !/[(){}]/.test(own) ? said('command') : { kind: 'command', target: '', text: '' };
}

/** Every command of a line that does something, in order. A shell asked to run a line (`bash -c "…"`) is that line. */
function partsOf(line: string, deep = 0): Part[] {
  return commandsOf(line).flatMap(({ words, piped }) => {
    const inner = SHELLS.has(nameOf(words[0]!)) ? words.findIndex((word) => /^-(?:\w*c|command)$/i.test(word)) : -1;
    if (inner > 0 && deep < 2) return partsOf(words.slice(inner + 1).join(' '), deep + 1);
    const part = readOne(words);
    return part && !(piped && LOOKS.has(part.kind)) ? [part] : [];
  });
}

/** What a command line does, or nothing when it only moves around (`cd`, `echo`). */
export function readCommand(line: string): CommandRead | undefined {
  // What starts like a page's code is no command: its text stays as it came.
  const parts = /^\s*<\w/.test(line) ? [] : partsOf(line);
  if (!parts.length) return undefined;
  const top = parts.reduce((best, part) => (ORDER.indexOf(part.kind) < ORDER.indexOf(best.kind) ? part : best));
  const also = [...new Set(parts.map((part) => part.kind))].filter((kind) => kind !== top.kind && CHANGES.has(kind));
  const more = [...new Set(parts.filter((part) => part !== top && QUOTED.has(part.kind) && part.text && part.text !== top.text).map((part) => part.text.replace(/\s+/g, ' ').trim()))];
  // Everything a line deletes is named, not only the first; names that come from another command are read in the line itself.
  const target = top.kind === 'delete' ? [...new Set(parts.filter((part) => part.kind === 'delete').map((part) => part.target))].filter(Boolean).join(', ') || line : top.target;
  return { kind: top.kind, target: target.replace(/\s+/g, ' ').trim(), also, more };
}

/** Whether a command only looks at files: what it prints is a file's own words, never news of something it started. */
export function onlyLooks(line: string): boolean {
  const parts = partsOf(line);
  return parts.length > 0 && parts.every((part) => LOOKS.has(part.kind) || ['files', 'edit', 'delete', 'commit', 'push', 'versions', 'web', 'stop'].includes(part.kind));
}
