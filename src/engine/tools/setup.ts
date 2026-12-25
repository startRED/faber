// The setup guide (host/src/setup.rs): whether a CLI is there and signed in, installing it from its maker, and opening the
// CLI's own sign-in for the person. Faber never sees what they type there, and runs the program unmodified.
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HandlersOf } from '../../contract/handlers.ts';
import type { Services } from '../../contract/ports.ts';
import type { AccountStatus } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { ToolBreak, Vendor } from '../../shared/model.ts';
import { installWindows, type InstallPorts } from '../../store/install.ts';
import { whileInstalling } from './install_hold.ts';

/** The status commands run at idle priority, so a busy PC slows them: 5 s once read a signed-in account as unsure. */
export const SIGN_IN_TIMEOUT = 20_000;
/** An installer of a CLI's own that has not ended by then never will. */
const PROGRAM_LIMIT = 15 * 60_000;

export interface TerminalCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
}
/** What other lanes bring. Without all of it the guide's commands say they are not in this version. */
export interface SetupParts {
  // contract-request: lane routing (`check`, `antigravity_account` and `login_args` of engine-drivers/src/account.rs).
  readonly accounts: {
    /** Asks the CLI; the verdict and the plan are kept, everything else it printed is dropped. */
    check(vendor: Vendor, withinMs: number): Promise<AccountStatus>;
    /** Reads the plan while nothing knows it, and the list of models when it is old. */
    signedIn(vendor: Vendor): Promise<void>;
    /** Its program is gone: its limits and billing are not shown or trusted. */
    gone(vendor: Vendor): void;
    /** The arguments of the CLI's own interactive sign-in. */
    loginArgs(vendor: Vendor): readonly string[];
  };
  // contract-request: core/sentinels.ts with the start reports of the drivers.
  readonly breaks: (vendor: Vendor) => ToolBreak[];
  // contract-request: `open` of host/src/terminal.rs, lane leaves. It refuses a piece with a character a shell acts on.
  readonly terminal: (command: TerminalCommand) => Promise<void>;
  // contract-request: the network of the desktop, and the person's PATH in `src/native`.
  readonly install: Pick<InstallPorts, 'fetch' | 'download' | 'register'> & {
    /** Tests: the one loopback server every download comes from. */
    readonly source?: string;
  };
  /** For a test. */
  readonly windows?: boolean;
}

export const vendorOf = (name: string): Vendor | undefined => {
  switch (name.trim().toLowerCase()) {
    case 'claude':
      return 'claude';
    case 'codex':
    case 'chatgpt':
      return 'codex';
    case 'gemini':
    case 'antigravity':
      return 'gemini';
    default:
      return undefined;
  }
};

export function setup(s: Services, { accounts, breaks, terminal, install, windows = process.platform === 'win32' }: SetupParts): Pick<HandlersOf<'tools'>, 'setup_check' | 'setup_install' | 'setup_sign_in'> {
  const person = process.env['USERPROFILE'] || process.env['HOME'] || homedir();
  return {
    async setup_check({ vendor: name }) {
      const vendor = vendorOf(name);
      if (!vendor) throw new Fail('error.setup.check');
      await s.launcher.refresh();
      if (!s.launcher.cli(vendor)) {
        accounts.gone(vendor);
        return { vendor, installed: false, account: 'unknown', canInstall: windows };
      }
      const account = await accounts.check(vendor, SIGN_IN_TIMEOUT);
      if (account === 'signedIn') {
        await accounts.signedIn(vendor);
        s.tell({ type: 'list' });
      }
      const broken = breaks(vendor);
      return { vendor, installed: true, account, canInstall: windows, ...(broken.length > 0 ? { broken } : {}) };
    },
    async setup_sign_in({ vendor: name }) {
      await s.launcher.refresh();
      const vendor = vendorOf(name);
      const cli = vendor && s.launcher.cli(vendor);
      if (!cli) throw new Fail('error.setup.signIn');
      await terminal({ command: cli.command, args: [...cli.prefix, ...accounts.loginArgs(vendor)], cwd: person }).catch(() => {
        throw new Fail('error.setup.signIn');
      });
    },
    setup_install: ({ vendor: name }) =>
      whileInstalling(s, async () => {
        const vendor = vendorOf(name);
        const say = (step: string, error?: string | null, detail?: string | null): void =>
          s.tell({ type: 'setup', vendor: vendor ?? 'claude', step, ...(error ? { error } : {}), ...(detail ? { detail } : {}) });
        if (!vendor || !windows) {
          say('failed', 'error.setup.unsupported', vendor ? 'Only Windows is supported' : 'Unknown vendor');
          throw new Fail('error.setup.unsupported');
        }
        const { source } = install;
        // Antigravity's goes where its own installer puts it, which is where Faber looks for it.
        const local = process.env['LOCALAPPDATA'] || join(person, 'AppData', 'Local');
        const destination = vendor === 'gemini' ? join(local, 'agy', 'bin') : source === undefined ? join(person, '.local', 'bin') : join(s.dataDir, 'bin');
        const request = {
          vendor, windows: true, arch: process.arch === 'arm64' ? 'arm64' : 'x86_64', dataDir: s.dataDir, destination, userProfile: person,
          ...(source === undefined ? {} : { sources: { loopback: source, claudeBase: source, codexRelease: `${source}/releases/latest`, agyBase: source } }),
        };
        await installWindows(request, {
          fetch: install.fetch,
          download: install.download,
          // A test never touches the person's PATH.
          register: source === undefined ? install.register : async () => {},
          async run(program, args, cwd, stop) {
            const ran = await s.programs.run({ file: program, args, cwd, withinMs: PROGRAM_LIMIT, ...(stop ? { stop } : {}) });
            const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
            return { code: ran.code, stdout: text(ran.stdout), stderr: text(ran.stderr) };
          },
          progress: ({ stage, key, detail }) => say(stage, key, detail),
        }).catch((e: unknown) => {
          throw new Fail(e instanceof Fail ? e.key : 'error.setup.install');
        });
        // Whoever keeps a list of models or accounts hears `clis` from here.
        await s.launcher.refresh();
        s.tell({ type: 'list' });
      }),
  };
}
