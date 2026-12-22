import { createSignal } from 'solid-js';
import { DEFAULT_EFFORT, type Choice, type Effort, type Message, type ModelInfo, type Vendor } from './api.ts';
import { fromEngine, t } from './i18n.ts';

export interface Option {
  label: string;
  /** The version of the model an alias runs, "5.5", once a reply has named one: a quiet suffix, never part of the name. */
  version?: string;
  choice: Choice;
  current?: boolean;
  efforts?: Effort[];
}

const VENDOR_NAME = { claude: 'Claude', codex: 'Codex' };
const ANTIGRAVITY_MODELS = ['gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-4-carbon'] as const;
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh'];
// shortcut: Auto profile ids are mirrored here; share metadata when the account model list exposes profiles.
const AUTO_MODELS = new Set(['gpt-6-luna', 'gpt-6-sol', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.3-astra']);

// Claude Code has no model list, so its aliases are fixed; ChatGPT's list comes from the account.
// Claude Code has no list that names versions, and an alias runs the newest model, so a family's version is the newest one
// any reply of this session came from (the same source as the reply header's "Haiku 5.5"). An old conversation's older
// reply never replaces it.
const [claudeVersions, setClaudeVersions] = createSignal<Record<string, [number, number]>>({});
const newer = (a: [number, number], b?: [number, number]) => !b || a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
/** Notes the models replies came from (full ids such as "claude-opus-5-5"). Called from an effect, never from a memo. */
export function noteReplied(ids: string[]): void {
  let next: Record<string, [number, number]> | undefined;
  for (const id of ids) {
    const seen = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
    if (!seen) continue;
    const version: [number, number] = [Number(seen[2]), Number(seen[3])];
    if (newer(version, (next ?? claudeVersions())[seen[1]!])) next = { ...(next ?? claudeVersions()), [seen[1]!]: version };
  }
  if (next) setClaudeVersions(next);
}
export function modelOptions(vendors: Vendor[], codexModels: ModelInfo[] = [], antigravityModels?: ModelInfo[]): Option[] {
  const options: Option[] = [{ label: t('model.autoChoose'), choice: { vendor: 'auto' } }];
  if (vendors.includes('claude')) {
    for (const [label, model] of [['Fable', 'fable'], ['Opus', 'opus'], ['Sonnet', 'sonnet'], ['Haiku', 'haiku']] as const) {
      options.push({ label: `Claude ${label}`, version: claudeVersions()[model]?.join('.'), choice: { vendor: 'claude', model }, current: true });
    }
  }
  if (vendors.includes('codex')) {
    // Each model by its own name, once the account lists them; Auto covers the moment before.
    for (const m of codexModels) options.push({ label: prettyModel(m.id), choice: { vendor: 'codex', model: m.id }, current: m.isDefault || AUTO_MODELS.has(m.id) });
  }
  if (vendors.includes('gemini')) {
    if (antigravityModels === undefined) {
      for (const model of ANTIGRAVITY_MODELS) options.push({ label: prettyModel(model), choice: { vendor: 'gemini', model }, current: true });
    } else {
      const families = new Map<string, { label: string; efforts: Set<Effort> }>();
      for (const variant of antigravityModels) {
        const effort = EFFORTS.find((level) => variant.id.endsWith(`-${level}`));
        const id = effort ? variant.id.slice(0, -effort.length - 1) : variant.id;
        const label = (effort ? variant.label.replace(/\s*\((?:low|medium|high|xhigh|extra high)\)$/i, '') : variant.label).trim() || prettyModel(id);
        const family = families.get(id) ?? { label, efforts: new Set<Effort>() };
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
  return options;
}

/** The effort levels a model offers: its own list, or the three every model has. The model menu and Settings both read this. */
export const effortsOf = (option?: Option): readonly Effort[] => option?.efforts ?? (['low', 'medium', 'high'] as const);

export const vendorName = (vendor: Vendor) => vendor === 'gemini' ? t('setup.antigravity') : VENDOR_NAME[vendor];

export function autoDecision(reply: Message | undefined) {
  if (!reply?.vendor || !reply.reason) return undefined;
  const moved = reply.reason === 'reason.moved.full' || reply.reason === 'reason.moved.summary';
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

/** Illustrative tasks for the fixed aliases described in the Auto task guide. Account-specific models keep their names. */
export function modelExample(option: Option): string | undefined {
  if (option.choice.vendor !== 'claude') return;
  switch (option.choice.model) {
    case 'fable': return t('model.example.fable');
    case 'opus': return t('model.example.opus');
    case 'sonnet': return t('model.example.sonnet');
    case 'haiku': return t('model.example.haiku');
  }
}

export function availableChoice(options: Option[], choice?: Choice): Choice {
  const option = choice && options.find((o) => o.choice.vendor === choice.vendor && o.choice.model === choice.model);
  if (!choice || !option) return { vendor: 'auto' };
  if (option.efforts && (!choice.effort || !option.efforts.includes(choice.effort))) return option.choice;
  return choice;
}

// "claude-sonnet-5-5" -> "Sonnet 5.5", "gpt-6-luna" -> "GPT-6 Luna", "sonnet" -> "Sonnet".
export function prettyModel(model: string | undefined): string {
  // "codex" is what the engine reports when the CLI named no model: that is no name to show.
  if (!model || model === 'codex') return t('model.default');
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
