// The Faber side of the runs a person starts by hand: the engine of `src/`, with a data folder of its own, driven over the
// lines of `src/host/main.ts`. It takes the environment it is started in, so by hand it finds the person's own CLIs and
// spends real quota; the checks of these scripts start them with the comparator's small environment and its fake CLI.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Engine } from '../compare/engine.mjs';
import { program } from '../evals/persona-eval.mjs';

const VENDORS = ['claude', 'codex', 'gemini'];
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The CLI as the engine would start it: the one the environment names (its variable is the engine's own), else the installed one. */
export function cliOf(vendor) {
  const named = process.env[`FABER_CLI_${vendor.toUpperCase()}`];
  if (named === undefined) return program(vendor);
  if (named === '') throw new Error(`${vendor} is not installed`);
  const { command, prefix } = JSON.parse(named);
  return [command, ...prefix];
}
export const installed = (vendor) => {
  try {
    return !!cliOf(vendor);
  } catch {
    return false;
  }
};

/** A started engine whose data is `<dir>/state`. It finds only the CLIs of `vendors`. */
export async function openFaber(dir, vendors) {
  const data = join(resolve(dir), 'state');
  mkdirSync(data, { recursive: true });
  const off = Object.fromEntries(VENDORS.filter((vendor) => !vendors.includes(vendor)).map((vendor) => [`FABER_CLI_${vendor.toUpperCase()}`, '']));
  const faber = new Faber(data, { ...process.env, FABER_DATA_DIR: data, FABER_HIDDEN: '1', ...off });
  try {
    await faber.engine.started();
    return faber;
  } catch (error) {
    await faber.engine.stop();
    throw error;
  }
}

class Faber {
  constructor(data, env) {
    this.data = data;
    this.engine = new Engine('ts', dirname(data), [], undefined, undefined, env);
  }

  /** What a command answers; a refusal is thrown with its key. */
  async ask(command, args = {}, timeout = undefined) {
    const said = await this.engine.call(command, args, undefined, timeout);
    if ('error' in said) throw new Error(`${command}: ${typeof said.error === 'string' ? said.error : JSON.stringify(said.error)}`);
    return said.ok;
  }

  /** Reads the plan of each AI, as the app does at its start: Auto and Faber's own steps ask nothing of one that may bill per use. */
  async confirmPlans(vendors) {
    await this.ask('quota_attention', { visible: true, focused: true });
    let left = vendors;
    for (const end = Date.now() + 60_000; left.length && Date.now() < end; await sleep(300)) {
      const { usage } = await this.ask('quota');
      const billed = usage.find((row) => left.includes(row.vendor) && !row.billingUnknown && (row.billedPerUse || row.overageOn));
      if (billed) throw new Error(`${billed.vendor} would bill this run: it needs a subscription with no paid use on`);
      left = left.filter((vendor) => !usage.some((row) => row.vendor === vendor && !row.billingUnknown));
    }
    if (left.length) throw new Error(`the plan of ${left.join(' and ')} could not be read`);
  }

  /** Full access, and the project of `folder`, added once. */
  async project(folder, separateCopies) {
    await this.ask('save_settings', { patch: { permissions: 'dontAsk' } });
    const [project] = await this.ask('open_folders', { paths: [resolve(folder)] });
    if (!project) throw new Error(`Faber does not work in ${folder}`);
    await this.ask('project_copies', { projectId: project.id, on: separateCopies });
    return project.id;
  }

  /** The id of the conversation. Its access is the settings' own. */
  send(text, { projectId, conversationId, vendor, model, effort }) {
    const choice = { vendor, ...(model && { model }), ...(effort && { effort }) };
    const req = { area: projectId ? 'project' : 'chat', text, images: [], files: [], choice, ...(projectId && { projectId }), ...(conversationId && { conversationId }) };
    return this.ask('send', { req });
  }

  /** A conversation with all its messages: the screen's window and every page before it. */
  async whole(id) {
    const c = await this.ask('open', { id });
    if (!c) return null;
    let { messages } = c;
    for (let left = c.earlier ?? 0; left > 0;) {
      const page = await this.ask('messages_before', { id, messageId: messages[0].id });
      if (!page?.length) break;
      messages = [...page, ...messages];
      left -= page.length;
    }
    return { ...c, messages };
  }

  /** What the ledger holds: the dollars spent, and how many pieces of work came with no price. */
  spent() {
    let ledger;
    try {
      ledger = JSON.parse(readFileSync(join(this.data, 'budget.json'), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      ledger = {};
    }
    const sum = (table) => Object.values(table ?? {}).reduce((all, one) => all + one, 0);
    const of = (name) => VENDORS.reduce((all, vendor) => all + sum(ledger[vendor]?.[name]), 0);
    return { usd: of('own_spend'), unpriced: of('unmetered') };
  }

  stop() {
    return this.engine.stop();
  }
}

/** The dollars between two readings of the ledger, or null when some of that work came with no price. */
export const spentSince = (before, after) => (after.unpriced === before.unpriced ? Math.max(0, after.usd - before.usd) : null);

export const lastReply = (conversation) => {
  const last = conversation?.messages.at(-1);
  return last?.role === 'assistant' ? last : undefined;
};

/** Git in a throwaway repository, without the person's own configuration. */
export function git(folder, ...args) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const run = spawnSync('git', args, { cwd: folder, env, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  if (run.status !== 0) throw new Error(`git ${args[0]} failed in the throwaway repository: ${run.error?.message ?? run.stderr}`);
  return run.stdout.trim();
}

/** A throwaway repository holding `files` (path to text) in one commit. */
export function seed(folder, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  git(folder, 'init', '-q', '-b', 'main');
  git(folder, 'add', '--', '.');
  git(folder, '-c', 'user.name=Faber Probe', '-c', 'user.email=probe@example.invalid', 'commit', '-q', '-m', 'first');
  return folder;
}
