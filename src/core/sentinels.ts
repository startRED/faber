// What a tool update can break of Faber's, read from each tool's own start report (task 452). One row per thing Faber
// depends on (`SENTINELS`); the verdict comes from what the tool says it loaded, never from its version (rule 6 of
// docs/product/models.md): the version only says when to look again.
//
// When: the first start after a tool's version differs from the one last seen judges every row that start can judge (a row
// whose part Faber did not pass in that start waits for one that does). A passed row is not read again until the version
// changes. The verdicts and the version live in `tool-checks.json`, so a restart reads nothing again.
//
// A failed row turns off the feature it guards for that tool only, where a switch already exists (`Switch`), and gives one
// line on the tool's card in Settings > Accounts and limits. On the next version the switch is lifted so the row can be
// judged again; a pass clears the line. A failed row with no switch is read again on later starts, so a one-off failure
// clears as soon as the part arrives. A failure no start judged again for a whole version leaves with the next one.
//
// Not covered, because no tool reports it at start: whether the instructions Faber appends arrive (no start report echoes
// them; only a live run would tell, and that spends the person's plan), Claude Code's and Codex's model lists (neither lists
// models when a session starts), and whether Codex connects Faber's tools (it reports server status only when asked).
import type { SentinelChecks, SentinelTool, ToolBreak, Vendor } from '../shared/model.ts';
import { PROFILES } from './route/profiles.ts';
import { charCount as count, takeChars as take, trim } from '../lib/text.ts';

/** What a failed row keeps of what it saw, for "Report". */
export const SAW_MAX = 400;
const VERSION_MAX = 64;
const NAMES_MAX = 64;
const NAME_MAX = 128;

/** A feature Faber already knows how to turn off for one tool. `claudePluginDir`: Claude Code's `--plugin-dir`. */
export type Switch = 'claudePluginDir';

/** What one row found in one start: `unjudged` when the tool said nothing that tells broken from slow. */
export type Verdict = { kind: 'unjudged' } | { kind: 'pass' } | { kind: 'fail'; saw: string };

/**
 * What a tool said at start, cut to what the rows read, beside what Faber asked of it in that start. An absent field means
 * Faber did not pass that part in this start, so its row cannot be judged here.
 */
export interface Seen {
  vendor: Vendor;
  version: string;
  /** Faber passed its guide as a plugin: the plugin and skill names the tool listed. */
  guide?: readonly string[];
  /** Faber passed its own tool server: that server's status as listed, null when it is not listed at all. */
  tools?: string | null;
  /** Faber gave the catalog's skills folder and the tool answered. */
  skills?: { ok: true } | { ok: false; said: string };
  /** The ids of Auto's table the tool listed among its models at start. */
  models?: readonly string[];
}

export const newSeen = (vendor: Vendor, version: string): Seen => ({ vendor, version: cleanVersion(version) });

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const cut = (text: string, most: number): string => take(text.replace(/\p{Cc}/gu, ''), most);

/** Claude Code's `system/init` line. `guide` and `tools` say what Faber passed in this start. */
export function claudeSeen(init: unknown, guide: boolean, tools: boolean): Seen {
  const version = field(init, 'claude_code_version');
  const seen = newSeen('claude', typeof version === 'string' ? version : '');
  if (guide) {
    const all = [...list(field(init, 'plugins')).map((p) => field(p, 'name')), ...list(field(init, 'skills'))];
    seen.guide = all
      .filter((n) => typeof n === 'string')
      .slice(0, NAMES_MAX)
      .map((n) => cut(n, NAME_MAX));
  }
  if (tools) {
    const row = list(field(init, 'mcp_servers')).find((s) => field(s, 'name') === 'faber');
    const status = field(row, 'status');
    seen.tools = row === undefined ? null : typeof status === 'string' ? cut(status, NAME_MAX) : '?';
  }
  return seen;
}

/** Auto's ids for one tool: `<model>-<effort>` beside the bare model a tool may list instead. */
const autoIds = (vendor: Vendor): [string, string][] =>
  PROFILES.filter((p) => p.vendor === vendor).map((p) => [`${p.model}-${p.effort}`, p.model]);

/** Antigravity's `initialize` version and the models its `session/new` (or load, resume) answer lists. */
export function antigravitySeen(version: string, models: readonly unknown[] | null): Seen {
  const seen = newSeen('gemini', version);
  if (models) {
    const listed = new Set(models.map((m) => field(m, 'modelId')).filter((id) => typeof id === 'string'));
    seen.models = autoIds('gemini')
      .filter(([id, model]) => listed.has(id) || listed.has(model))
      .map(([id]) => id);
  }
  return seen;
}

/** One thing Faber depends on, for one tool, and how its start report says whether it arrived. */
export interface Sentinel {
  /** The kind, also the screen's key (`sentinel.<kind>`). */
  kind: ToolBreak['kind'];
  vendor: Vendor;
  /** What Faber depends on, and where the start report says it. */
  depends: string;
  /** The feature turned off for this tool while the row fails. */
  guards: Switch | null;
  read: (seen: Seen, tool: SentinelTool) => Verdict;
}

const UNJUDGED: Verdict = { kind: 'unjudged' };
const PASS: Verdict = { kind: 'pass' };
const fail = (saw: string): Verdict => ({ kind: 'fail', saw });

export const SENTINELS: readonly Sentinel[] = [
  {
    kind: 'guide',
    vendor: 'claude',
    depends: "Faber's guide folder loads as a plugin: `system/init` lists `faber-guide` among `plugins` or `skills`",
    guards: 'claudePluginDir',
    read: ({ guide }) => {
      if (!guide) return UNJUDGED;
      // Only the count of the person's own plugins and skills: their names stay on this PC.
      return guide.some((n) => n === 'faber-guide' || n.startsWith('faber-guide:'))
        ? PASS
        : fail(`faber-guide not listed among ${guide.length} plugins and skills`);
    },
  },
  {
    kind: 'tools',
    vendor: 'claude',
    depends: "Faber's own tools connect: `system/init` lists the `faber` server among `mcp_servers` as `connected`, not `failed`",
    guards: null,
    // Only a server the tool says failed is broken. Any other word (pending, needs-auth) may only be slow, and a server not
    // listed at all is no verdict either: the recorded starts that passed Faber's in-process server list none, so its
    // absence cannot tell broken from not reported.
    read: ({ tools }) => (tools === 'connected' ? PASS : tools === 'failed' ? fail('faber: failed') : UNJUDGED),
  },
  {
    kind: 'skills',
    vendor: 'codex',
    depends: "The catalog's skills folder: Codex answers `skills/extraRoots/set` without an error",
    guards: null,
    read: ({ skills }) => (!skills ? UNJUDGED : skills.ok ? PASS : fail(`skills/extraRoots/set refused: ${skills.said}`)),
  },
  {
    kind: 'models',
    vendor: 'gemini',
    depends: "The models of Auto's table it listed before: `session/new` lists them in `models.availableModels`",
    guards: null,
    // Compared with the previous version, so a model the account never had is no alarm.
    read: ({ models }, tool) => {
      if (!models) return UNJUDGED;
      const gone = tool.models.filter((m) => !models.includes(m));
      return gone.length === 0 ? PASS : fail(`no longer listed: ${gone.join(', ')}`);
    },
  },
];

const environmentHomes = (): string[] => [process.env['USERPROFILE'], process.env['HOME']].filter((h) => h !== undefined);

/** A version as a tool prints it, kept only when it reads like one. */
export function cleanVersion(version: string): string {
  const bare = trim(version);
  return bare.length <= VERSION_MAX && /^[A-Za-z0-9._+-]+$/.test(bare) ? bare : '';
}

/** What a tool said, with the person's home folder written `~`, since "Report" copies it to send to someone else. */
function hidden(text: string, homes: readonly string[]): string {
  let out = text;
  for (const home of homes) {
    if (count(home) <= 3) continue;
    for (const form of [home.replaceAll('/', '\\'), home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\')]) {
      out = out.replaceAll(form, () => '~');
    }
  }
  return out;
}

const newTool = (): SentinelTool => ({ version: '', pass: [], fail: {}, models: [] });

/**
 * Takes one start report. True when anything changed (the caller saves): a new version, or a row judged for the first time
 * on this version. A start of a known version whose rows are judged reads nothing and changes nothing.
 */
export function note(checks: SentinelChecks, seen: Seen, homes: readonly string[] = environmentHomes()): boolean {
  if (seen.version === '') return false;
  const tool = (checks.tools[seen.vendor] ??= newTool());
  let changed = false;
  if (tool.version !== seen.version) {
    // A failure judged on the version before this one waits for its verdict on this one; an older one was never judged
    // again (its part is no longer used) and leaves.
    const before = tool.version;
    tool.version = seen.version;
    tool.fail = Object.fromEntries(Object.entries(tool.fail).filter(([, f]) => f.version === before));
    tool.pass = [];
    changed = true;
  }
  for (const row of SENTINELS) {
    if (row.vendor !== seen.vendor) continue;
    const failing = tool.fail[row.kind]?.version === tool.version;
    // A failure whose feature is switched off cannot be read again on this version; one with no switch can.
    if (tool.pass.includes(row.kind) || (failing && row.guards !== null)) continue;
    const verdict = row.read(seen, tool);
    if (verdict.kind === 'unjudged' || (verdict.kind === 'fail' && failing)) continue;
    if (verdict.kind === 'pass') {
      delete tool.fail[row.kind];
      tool.pass.push(row.kind);
    } else {
      tool.fail[row.kind] = { version: tool.version, saw: cut(hidden(verdict.saw, homes), SAW_MAX) };
    }
    if (row.kind === 'models' && seen.models) tool.models = [...seen.models];
    changed = true;
  }
  return changed;
}

/**
 * Whether a failed row turns this feature off: only while the tool is still on the version it failed on, so the next
 * version gets it back and judges it again.
 */
export function off(checks: SentinelChecks, vendor: Vendor, which: Switch): boolean {
  const tool = checks.tools[vendor];
  if (!tool) return false;
  return SENTINELS.some((row) => row.vendor === vendor && row.guards === which && tool.fail[row.kind]?.version === tool.version);
}

/** The lines of one tool's card, in the table's order. */
export function broken(checks: SentinelChecks, vendor: Vendor): ToolBreak[] {
  const tool = checks.tools[vendor];
  if (!tool) return [];
  return SENTINELS.filter((row) => row.vendor === vendor).flatMap((row) => {
    const f = tool.fail[row.kind];
    return f ? [{ vendor, kind: row.kind, version: f.version, saw: f.saw }] : [];
  });
}

/** A file edited by hand or written by another version keeps only what it can still mean. */
export function sanitized(checks: SentinelChecks, homes: readonly string[] = environmentHomes()): SentinelChecks {
  const tools: SentinelChecks['tools'] = {};
  for (const [vendor, tool] of Object.entries(checks.tools) as [Vendor, SentinelTool][]) {
    const known = (kind: string): boolean => SENTINELS.some((row) => row.vendor === vendor && row.kind === kind);
    const failed = Object.entries(tool.fail).flatMap(([kind, f]) => {
      const version = cleanVersion(f.version);
      // A failure with no version it can be tied to would switch a feature off for no version at all.
      return known(kind) && version !== '' ? [[kind, { version, saw: cut(hidden(f.saw, homes), SAW_MAX) }] as const] : [];
    });
    const ids = autoIds(vendor).map(([id]) => id);
    tools[vendor] = {
      version: cleanVersion(tool.version),
      pass: tool.pass.filter(known).filter((k, i, all) => k !== all[i - 1]),
      fail: Object.fromEntries(failed),
      models: tool.models.filter((m) => ids.includes(m)),
    };
  }
  return { tools };
}
