import { createSignal } from 'solid-js';
import { DEFAULT_EFFORT, type Choice, type Effort, type LocalChoice, type Message, type ModelInfo, type ModelProfile, type Vendor } from './api.ts';
import { fromEngine, t } from './i18n.ts';

export interface Option {
  label: string;
  /** The version an alias runs, "5.6". */
  version?: string;
  choice: Choice;
  current?: boolean;
  efforts?: Effort[];
}

const VENDOR_NAME = { claude: 'Claude', codex: 'Codex' };
const ANTIGRAVITY_MODELS = ['gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-4-carbon'] as const;
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh'];

// What every model scored, from the engine's table (`route.rs`). Claude Code has no model list, so its aliases are fixed, and the
// engine runs an alias as the version this table names; ChatGPT's list comes from the account.
const [profiles, setProfiles] = createSignal<readonly ModelProfile[]>([]);
export const noteProfiles = (list: readonly ModelProfile[] = []) => void setProfiles(list);
const aliasVersion = (alias: string) => profiles().map((p) => new RegExp(`^claude-${alias}-(\\d+)-(\\d+)`).exec(p.model)).find(Boolean)?.slice(1).join('.');
// A reply keeps the id of the model on this PC that wrote it; its name comes from the list.
const [localNames, setLocalNames] = createSignal<Record<string, string>>({});
export const noteLocal = (models: LocalChoice[] = []): void => { setLocalNames(Object.fromEntries(models.map((m) => [m.id, m.name]))); };

/** An Antigravity variant as one model and one effort: "gemini-4-neon-medium" is "Gemini 4 Neon" at medium. */
function variantOf({ id, label }: ModelInfo) {
  const effort = EFFORTS.find((level) => id.endsWith(`-${level}`));
  return {
    id: effort ? id.slice(0, -effort.length - 1) : id,
    effort,
    label: (effort ? label.replace(/\s*\((?:low|medium|high|xhigh|extra high)\)$/i, '') : label).trim(),
  };
}

// The same for the Antigravity account's list: a reply is signed with the name its model was picked by. Claude Code's
// replies carry the same Claude ids, so those keep their own names.
const [accountNames, setAccountNames] = createSignal<Record<string, string>>({});
export const noteAntigravity = (models: ModelInfo[] = []): void => {
  setAccountNames(Object.fromEntries(models.flatMap((m) => {
    const { id, label } = variantOf(m);
    return label && !id.startsWith('claude-') ? [[id, label], [m.id, label]] : [];
  })));
};

// ChatGPT's ids name a version and a family: "gpt-6.3-astra". A model is superseded only when the account also lists a
// newer one of its family (a bare "gpt-5": any newer one), so a model that arrives tomorrow is current.
const gptId = (id: string) => /^gpt-(\d+(?:\.\d+)*)(?:-(.+))?$/.exec(id);
const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0;

function currentGpt(model: ModelInfo, listed: ModelInfo[]): boolean {
  // Until the engine's scores arrive, nothing says what Auto can still pick: fold nothing.
  if (model.isDefault || !profiles().length || profiles().some((p) => p.vendor === 'codex' && p.model === model.id)) return true;
  const own = gptId(model.id);
  return !own || !listed.some((other) => {
    const one = gptId(other.id);
    return !!one && (!own[2] || one[2] === own[2]) && newer(one[1]!, own[1]!);
  });
}

export function modelOptions(vendors: Vendor[], codexModels: ModelInfo[] = [], antigravityModels?: ModelInfo[], local: LocalChoice[] = []): Option[] {
  const options: Option[] = [{ label: t('model.autoChoose'), choice: { vendor: 'auto' } }];
  if (vendors.includes('claude')) {
    for (const [label, model] of [['Fable', 'fable'], ['Opus', 'opus'], ['Sonnet', 'sonnet'], ['Haiku', 'haiku']] as const) {
      options.push({ label: `Claude ${label}`, version: aliasVersion(model), choice: { vendor: 'claude', model }, current: true });
    }
  }
  if (vendors.includes('codex')) {
    // Each model by its own name, once the account lists them; Auto covers the moment before.
    for (const m of codexModels) options.push({ label: prettyModel(m.id), choice: { vendor: 'codex', model: m.id }, current: currentGpt(m, codexModels) });
  }
  if (vendors.includes('gemini')) {
    if (antigravityModels === undefined) {
      for (const model of ANTIGRAVITY_MODELS) options.push({ label: prettyModel(model), choice: { vendor: 'gemini', model }, current: true });
    } else {
      const families = new Map<string, { label: string; efforts: Set<Effort> }>();
      for (const variant of antigravityModels) {
        const { id, effort, label } = variantOf(variant);
        const family = families.get(id) ?? { label: label || prettyModel(id), efforts: new Set<Effort>() };
        if (effort) family.efforts.add(effort);
        families.set(id, family);
      }
      for (const [model, family] of families) {
        const efforts = EFFORTS.filter((effort) => family.efforts.has(effort));
        const effort = efforts.includes(DEFAULT_EFFORT) ? DEFAULT_EFFORT : efforts[0];
        options.push({ label: family.label, choice: { vendor: 'gemini', model, ...(effort && { effort }) }, efforts, current: true });
      }
    }
  }
  // How long it thinks is one of its own settings, so it has no effort to choose.
  for (const m of local) options.push({ label: m.name, choice: { vendor: 'local', model: m.id }, efforts: [], current: true });
  return options;
}

/** The effort levels a model offers: its own list, or the three every model has. The model menu and Settings both read this. */
export const effortsOf = (option?: Option): readonly Effort[] => option?.efforts ?? (['low', 'medium', 'high'] as const);

export const vendorName = (vendor: Vendor) => vendor === 'gemini' ? t('setup.antigravity') : vendor === 'local' ? t('model.thisPc') : VENDOR_NAME[vendor];

export function autoDecision(reply: Message | undefined) {
  if (!reply?.vendor || !reply.reason) return undefined;
  const moved = /^reason\.moved\.(?:full|summary|recent)$/.test(reply.reason);
  if (!moved && !/^reason\.(?:auto[A-Z]|route\.)/.test(reply.reason)) return undefined;
  const route = moved ? undefined : reply.acts?.findLast((act) => act.kind === 'route');
  const params = route?.params;
  const vendor = params?.vendor;
  return {
    vendor: vendor === 'claude' || vendor === 'codex' || vendor === 'gemini' ? vendor : reply.vendor,
    model: params?.model ?? reply.model,
    effort: params ? EFFORTS.find((level) => level === params.effort) : reply.effort,
    explanation: autoExplanation(reply, route?.why),
  };
}

function autoExplanation(reply: Message, reason?: string) {
  const vendor = reply.vendor;
  if (vendor && reply.reason?.startsWith('reason.moved.')) {
    const from = reply.movedFrom;
    const key = from && from !== vendor ? reply.reason : reply.reason.replace('reason.moved.', 'reason.moved.same.');
    return fromEngine(key, { from: from ? vendorName(from) : '', to: vendorName(vendor) });
  }
  if (reply.pace?.kind === 'limit') return t('reason.pace.limit', { vendor: vendorName(reply.pace.vendor) });
  return fromEngine(reason ?? reply.reason);
}

const scoresOf = ({ choice }: Option) => profiles().filter((p) => p.vendor === choice.vendor
  && (p.model === choice.model || (p.vendor === 'claude' && p.model.split('-')[1] === choice.model)));
const atMedium = (scores: ModelProfile[]) => scores.find((p) => p.effort === DEFAULT_EFFORT) ?? scores[0]!;

/** What a model scored at `effort`, or at Medium when that effort was not measured. */
export function scoreOf(option: Option, effort: Effort = DEFAULT_EFFORT): ModelProfile | undefined {
  const scores = scoresOf(option);
  return scores.find((p) => p.effort === effort) ?? (scores.length ? atMedium(scores) : undefined);
}

/** The three bars of a model, 0 to 1 and fuller is better. Time and price span two orders of magnitude, so theirs are logarithmic. */
export function bars(score: ModelProfile): { iq: number; speed: number; saving: number } {
  const all = profiles();
  const spare = (value: number, of: (p: ModelProfile) => number) => {
    const [least, most] = [Math.min(...all.map(of)), Math.max(...all.map(of))];
    return most > least ? Math.max(0.04, Math.log(most / value) / Math.log(most / least)) : 1;
  };
  return { iq: score.iq / Math.max(...all.map((p) => p.iq)), speed: spare(score.secs, (p) => p.secs), saving: spare(score.cost, (p) => p.cost) };
}

/** What a model is for, read from the scores beside the same AI's other models, so the line stays true when the numbers move. */
export function modelRole(option: Option, options: readonly Option[]): string | undefined {
  const rank = (one: Option) => {
    const scores = scoresOf(one);
    return scores.length ? { one, iq: Math.max(...scores.map((p) => p.iq)), cost: atMedium(scores).cost } : undefined;
  };
  const own = rank(option);
  if (!own) return undefined;
  const others = options.filter((o) => o.choice.vendor === option.choice.vendor && o.choice.model !== option.choice.model).map(rank).filter((o) => !!o);
  if (others.every((o) => o.iq <= own.iq)) return t('model.role.best');
  // The cheapest one is for simple tasks only when it is well behind; close to the best, it does most of the work.
  if (others.every((o) => o.cost >= own.cost)) return t(own.iq < 0.75 * Math.max(...others.map((o) => o.iq)) ? 'model.role.light' : 'model.role.near');
  const better = others.filter((o) => o.iq > own.iq && o.cost < own.cost).sort((a, b) => b.iq - a.iq)[0];
  return better ? t('model.role.outdone', { model: [better.one.label, better.one.version].filter(Boolean).join(' ') }) : t('model.role.everyday');
}

export function availableChoice(options: Option[], choice?: Choice): Choice {
  const option = choice && options.find((o) => o.choice.vendor === choice.vendor && o.choice.model === choice.model);
  // A model on this PC that left stays chosen, and sending says so: Auto would hand the message to a subscription.
  // So does one of Antigravity while its account is not connected: it is checked some seconds after Faber opens.
  if (choice && !option && (choice.vendor === 'local' || (choice.vendor === 'gemini' && !options.some((o) => o.choice.vendor === 'gemini')))) return choice;
  if (!choice || !option) return { vendor: 'auto' };
  if (option.efforts && (!choice.effort || !option.efforts.includes(choice.effort))) return option.choice;
  return choice;
}

// "claude-sonnet-5-5" -> "Sonnet 5.5", "gpt-6-luna" -> "GPT-6 Luna", "sonnet" -> "Sonnet".
export function prettyModel(model: string | undefined): string {
  // "codex" is what the engine reports when the CLI named no model: that is no name to show.
  if (!model || model === 'codex') return t('model.default');
  if (model.startsWith('local-')) return localNames()[model] ?? t('model.thisPc');
  const listed = accountNames()[model];
  if (listed) return listed;
  if (model === 'gemini-pro-orchestrator-neon') return 'Orchestrator (Neon)';
  if (model === 'gemini-pro-orchestrator-g1-pro') return 'Orchestrator (Argon)';
  if (model === 'gpt-oss-120b' || model === 'gpt-oss-120b-medium') return 'GPT-OSS 120B';
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(model);
  if (claude) return `${cap(claude[1]!)} ${claude[2]}.${claude[3]}`;
  const gpt = /^gpt-([\d.]+)(?:-(.+))?$/.exec(model);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${gpt[2].split('-').map(cap).join(' ')}` : ''}`;
  const gemini = /^gemini-(?:([\d.]+)-)?(.+)$/.exec(model);
  if (gemini) return `Gemini ${gemini[1] ? `${gemini[1]} ` : ''}${gemini[2]!.split('-').map(cap).join(' ')}`;
  return cap(model);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
