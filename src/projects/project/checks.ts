// The proof a project declares and its owner confirmed: the commands of its rules file or a detected default, what installs
// its dependencies first, and the confirmation Settings > Projects saves. Faber's checks read this to know what to run
// (verify.ts). Nothing here runs a command: it turns the project's own rules into the list the screen shows.
import { isUtf8 } from 'node:buffer';
import { lstat, readFile, stat } from 'node:fs/promises';
import { byteLength, lines, trim, words } from '../../lib/text.ts';
import { asText, field, isRecord } from '../../lib/json.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import type { ProofView } from '../../shared/projects.ts';
import { join } from '../../store/permissions/path.ts';

export { nodeTool } from '../own_launch.ts';
export type { ProofView };

/** The most proof commands a project may declare. */
export const MAX_COMMANDS = 12;
const DOC_MAX = 256 * 1024;
type Source = ProofView['source'];

/** The lines of the first code block under a heading that says "Proof commands". A line may chain commands with `&&`. */
export function parseDeclared(markdown: string): string[] {
  let found = false;
  let inside = false;
  const commands: string[] = [];
  for (const line of lines(markdown)) {
    const said = trim(line);
    if (inside) {
      if (said.startsWith('```')) return commands;
      const command = said.startsWith('$ ') ? said.slice(2) : said;
      if (command === '' || command.startsWith('#')) continue;
      commands.push(...command.split('&&').map(trim).filter((c) => c !== ''));
    } else if (found && said.startsWith('```')) inside = true;
    else if (said.startsWith('#')) found = trim(said.replace(/^#+/, '')).toLowerCase().startsWith('proof commands');
  }
  return commands;
}

const isPlainFile = (path: string): Promise<boolean> => lstat(path).then((own) => own.isFile(), () => false);
const isFile = (path: string): Promise<boolean> => stat(path).then((own) => own.isFile(), () => false);
/** A project's text file, never through a link; null for one that is too big, no text or not there. */
async function readDoc(path: string): Promise<string | null> {
  try {
    const own = await lstat(path);
    if (!own.isFile() || own.size > DOC_MAX) return null;
    const bytes = await readFile(path);
    return isUtf8(bytes) ? bytes.toString() : null;
  } catch {
    return null;
  }
}

const hasTestTarget = (makefile: string): boolean => lines(makefile).some((line) => /^test[ \t]*:(?!=)/.test(line));

/** The npm scripts of a `package.json` that count as checks. */
function scriptChecks(text: string): string[] {
  let scripts: unknown;
  try {
    scripts = field(JSON.parse(text), 'scripts');
  } catch {
    return [];
  }
  const usable = (key: string): boolean => {
    const said = trim(asText(field(scripts, key)) ?? '');
    return said !== '' && !(key === 'test' && said.toLowerCase().includes('no test specified'));
  };
  if (!isRecord(scripts)) return [];
  return [['test', 'npm test'], ['typecheck', 'npm run typecheck'], ['lint', 'npm run lint'], ['build', 'npm run build']].flatMap(
    ([key = '', command = '']) => (usable(key) ? [command] : []),
  );
}

/** What the project declares: the "Proof commands" of AGENTS.md or CLAUDE.md, else a detected default. */
export async function declared(root: string): Promise<{ commands: string[]; source: Source }> {
  for (const [file, source] of [['AGENTS.md', 'agents'], ['CLAUDE.md', 'claude']] as const) {
    const commands = parseDeclared((await readDoc(join(root, file))) ?? '');
    if (commands.length > 0) return { commands: commands.slice(0, MAX_COMMANDS), source };
  }
  const detected = scriptChecks((await readDoc(join(root, 'package.json'))) ?? '');
  if (await isPlainFile(join(root, 'Cargo.toml'))) detected.push('cargo test');
  if (await isPlainFile(join(root, 'go.mod'))) detected.push('go test ./...');
  if ((await isPlainFile(join(root, 'pytest.ini'))) || (await readDoc(join(root, 'pyproject.toml')))?.includes('pytest')) detected.push('pytest');
  if (detected.length === 0 && hasTestTarget((await readDoc(join(root, 'Makefile'))) ?? '')) detected.push('make test');
  return { commands: detected.slice(0, MAX_COMMANDS), source: detected.length === 0 ? 'none' : 'detected' };
}

/** One command as program and arguments, without a shell. Null for a command that needs a shell (a pipe, a redirect, a
 * substitution, a quote) or that names a program by path: the owner edits it into plain words. */
export function commandTokens(line: string): string[] | null {
  const tokens = words(line);
  const program = tokens[0];
  const plain = program !== undefined && tokens.length <= 32 && byteLength(line) <= 512;
  return plain && !/[\p{Cc}|&;<>$`"'(){}*?^%!]/u.test(line) && !/[/\\:]/.test(program) ? tokens : null;
}

/** The saved confirmation: the declared list, the confirmed commands and the setup the owner saw (absent in a confirmation
 * saved before the setup was part of it, which therefore asks again). */
function stored(project: Project): { declared: string[]; commands: string[]; setup: string[] | null } | null {
  const proof = field(project, 'proof');
  const list = (key: string): string[] | null => {
    const value = field(proof, key);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
  };
  const [was, commands] = [list('declared'), list('commands')];
  return was && commands && { declared: was, commands, setup: list('setup') };
}
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The proof of a project as the screen shows it. */
export const view = (project: Project): Promise<ProofView> => viewIn(project, project.path);

/** The proof as it holds in `folder`, the project folder or a copy of it: the declared list and the setup come from the
 * folder, but the confirmation is weighed against the setup the person saw, the project folder's. A copy's own state (a
 * gitignored `Cargo.lock` a build created there) adds setup lines the person never saw and does not drop their list. */
export async function viewIn(project: Project, folder: string): Promise<ProofView> {
  const { commands: now, source } = await declared(folder);
  const setup = await setupIn(folder);
  const shown = folder === project.path ? setup : await setupIn(project.path);
  const saved = stored(project);
  if (saved && same(saved.declared, now) && saved.commands.length > 0 && saved.setup && same(saved.setup, shown))
    return { commands: saved.commands, declared: now, source, confirmed: true, changed: false, setup, autoFound: false };
  const autoFound = source === 'detected' && now.length > 0 && !saved && now.every((c) => commandTokens(c) !== null);
  return { commands: [...now], declared: now, source, confirmed: false, changed: saved !== null, setup, autoFound };
}

/**
 * What Faber runs to prove the work in `folder`. While the declared list differs from the one the person confirmed, both run:
 * the agent can change the declaration, and must not be able to take a confirmed check away by it.
 */
export async function proving(project: Project, folder: string): Promise<Pick<ProofView, 'commands' | 'setup'>> {
  const { commands, setup, changed } = await viewIn(project, folder);
  const confirmed = changed ? (stored(project)?.commands ?? []) : [];
  return { commands: [...new Set([...confirmed, ...commands])], setup };
}

/** What installs the project's dependencies before the proofs, found the way the proofs are: `npm ci` when there is a package
 * lock, `cargo fetch` when there is a Cargo lock. `has` says whether a root file exists. */
export async function setupCommands(has: (file: string) => Promise<boolean>): Promise<string[]> {
  const found: string[] = [];
  if ((await has('package.json')) && (await has('package-lock.json'))) found.push('npm ci');
  if ((await has('Cargo.toml')) && (await has('Cargo.lock'))) found.push('cargo fetch');
  return found;
}
const setupIn = (folder: string): Promise<string[]> => setupCommands((file) => isFile(join(folder, file)));

/** The project with the owner's confirmed list. The list may differ from the declared one (the edit option); what is kept is
 * both, so a later change of the declared list asks again. `seen` is the setup and `seenDeclared` the declared list the owner
 * was shown: if what the project would install or declare now is something else, nothing is saved and the screen reads and
 * shows the list again. Throws the `reason.proof.*` key. */
export async function confirm(project: Project, commands: readonly string[], seen: readonly string[], seenDeclared: readonly string[]): Promise<Project> {
  // Stale snapshots are refused first, so an invalid draft never hides that the files moved on.
  const { commands: now } = await declared(project.path);
  if (!same(now, seenDeclared)) throw new Fail('reason.proof.declaredChanged');
  const setup = await setupIn(project.path);
  if (!same(setup, seen)) throw new Fail('reason.proof.setupChanged');
  if (commands.length === 0 || commands.length > MAX_COMMANDS || commands.some((c) => commandTokens(c) === null)) throw new Fail('reason.proof.command');
  return { ...project, proof: { declared: now, commands: [...commands], setup } } as Project;
}
