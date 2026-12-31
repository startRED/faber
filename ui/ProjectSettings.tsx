import { createEffect, createSignal, For, type JSX, onCleanup, onMount, Show } from 'solid-js';
import { accessChoices, api, type Choice, errorText, type GoalsView, type PermissionMode, type Project, type ProjectLimits, type ProofView } from './api.ts';
import { inOrder } from './appearance.ts';
import { Collapse, Opt, PickMenu, Toggle } from './controls.tsx';
import { ModelMenu } from './ModelMenu.tsx';
import { availableChoice, type Option } from './models.ts';
import { Icon } from './Glyphs.tsx';
import { fromEngine, money, t } from './i18n.ts';
import { animateList } from './motion.ts';
import { keep, kept, release, useDraft } from './unsent.ts';

// Settings, Projects: whether each project's conversations work in separate copies and, inside each project, its pause, its
// rules, its own model and access and the checks Faber runs on its work. The project screen itself shows none of it.

/** How many checks a project has and where they were read from, in one short line. */
export const proofCount = (p: ProofView) =>
  p.source === 'none' || p.commands.length === 0 ? t('projects.status.none') : t(`projects.proof.count.${p.source}`, { n: p.commands.length });

/** A disclosure that keeps nothing in the page while it is closed. */
export function More(props: { label: string; open?: string; class?: string; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false);
  return (
    <>
      <button type="button" class={props.class ?? 'more'} aria-expanded={open()} onClick={() => setOpen(!open())}>
        {open() && props.open ? props.open : props.label}
      </button>
      <Collapse open={open()}>{props.children}</Collapse>
    </>
  );
}

/** The project's checks, the setup first. */
export function ProofList(props: { proof: ProofView; setupOnly?: boolean }) {
  return (
    <div class="proof-cmds">
      <Show when={(props.proof.setup ?? []).length > 0}>
        <p class="hint">{t('projects.proof.setup')}</p>
        <ul class="proof-list" data-testid="proof-setup">
          <For each={props.proof.setup}>{(command) => <li><code>{command}</code></li>}</For>
        </ul>
      </Show>
      <Show when={!props.setupOnly}>
        <ul class="proof-list" aria-label={t('projects.proof.title')} data-testid="proof-commands">
          <For each={props.proof.commands}>{(command) => <li><code>{command}</code></li>}</For>
        </ul>
      </Show>
    </div>
  );
}

/** What a project may start its new conversations with: the models offered and what Settings says today. */
export interface Starts { options: Option[]; choice: Choice; access: PermissionMode }

export function ProjectsSection(props: { projects: Project[]; review?: JSX.Element; starts?: Starts }) {
  return (
    <Show when={props.projects.length > 0} fallback={<>{props.review}<p class="hint">{t('set.projects.none')}</p></>}>
      <section class="st-group" aria-labelledby="set-copies-title">
        <h3 class="st-title" id="set-copies-title">{t('set.group.copies')}</h3>
        <div class="st-card psets-copies">
          <For each={props.projects.map((p) => p.id)}>
            {(id) => <Show when={props.projects.find((p) => p.id === id)}>{(project) => <CopyRow project={project()} />}</Show>}
          </For>
        </div>
      </section>
      {props.review}
      {/* The whole list is one row of the Settings search: what a project holds is behind its Open. */}
      <section class="st-group" data-opt="set-projects" aria-labelledby="set-projects-title">
        <h3 class="st-title" id="set-projects-title">{t('set.group.yourProjects')}</h3>
        <p class="st-hint">{t('set.projects.listHint')}</p>
        <div class="psets" ref={animateList}>
          <div class="pset-cols" aria-hidden="true">
            <span>{t('set.projects.colFolder')}</span>
            <span>{t('set.projects.colChecks')}</span>
          </div>
          <For each={props.projects.map((p) => p.id)}>
            {(id) => <Show when={props.projects.find((p) => p.id === id)}>{(project) => <Entry project={project()} starts={props.starts} />}</Show>}
          </For>
        </div>
      </section>
    </Show>
  );
}

/** Whether each new conversation of one project works in a separate copy; the conversations that already have one keep it. */
function CopyRow(props: { project: Project }) {
  const [separate, setSeparate] = createSignal(props.project.separateCopies !== false);
  createEffect(() => setSeparate(props.project.separateCopies !== false));
  const [error, setError] = createSignal<string>();
  const copies = async (on: boolean) => {
    setError(undefined);
    try {
      await api.projectCopies(props.project.id, on);
      setSeparate(on);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  };
  return (
    <>
      <Toggle
        id={`pset-${props.project.id}-copies`}
        label={props.project.name}
        hint={t(props.project.repository === false ? 'set.projects.copiesNoGit' : 'set.projects.copies')}
        more={[t('set.projects.copiesDesc'), t('set.projects.copiesTech')]}
        checked={separate()}
        onChange={copies}
      />
      <Show when={error()}>
        <p class="note err" role="alert">{fromEngine(error())}</p>
      </Show>
    </>
  );
}

/** One project as a row of the table: its folder, whether it is paused, the first of its checks and Open, which shows the rest. It reads its checks
 * when the page opens (one small file read per project). */
function Entry(props: { project: Project; starts?: Starts }) {
  const [open, setOpen] = createSignal(false);
  const [proof, setProof] = createSignal<ProofView>();
  let gone = false;
  onCleanup(() => (gone = true));
  onMount(() => void api.projectProof(props.project.id).then((p) => !gone && setProof(p), () => undefined));
  const first = () => proof()?.commands[0];
  return (
    <section class="pset st-card" data-project={props.project.id}>
      <button type="button" class="pset-head" aria-expanded={open()} onClick={() => setOpen(!open())}>
        <span class="pset-who">
          <Icon name="folder" small />
          <span class="t" title={props.project.path}>{props.project.name}</span>
          <Show when={props.project.paused}><span class="paused-tag">{t('projects.paused')}</span></Show>
        </span>
        <span class="s">
          <Show when={first()} fallback={proof() ? t('set.projects.noneYet') : ''}>
            <code>{first()}</code>
            <Show when={(proof()?.commands.length ?? 0) > 1}> +{(proof()?.commands.length ?? 1) - 1}</Show>
          </Show>
        </span>
        <span class="btn" aria-hidden="true">{t(open() ? 'set.projects.close' : 'set.projects.open')}</span>
      </button>
      <Collapse open={open()}>
        <Body project={props.project} starts={props.starts} onProof={setProof} />
      </Collapse>
    </section>
  );
}

/** A model and an access level of the project's own for new conversations; off, they follow Settings. */
function StartRows(props: { project: Project; starts: Starts }) {
  const [saved, setSaved] = createSignal(props.project.starts);
  createEffect(() => setSaved(props.project.starts));
  const [error, setError] = createSignal<string>();
  const save = async (next: Project['starts']) => {
    setError(undefined);
    try {
      await api.projectStarts(props.project.id, next);
      setSaved(next);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  };
  const row = (name: string) => `pset-${props.project.id}-${name}`;
  return (
    <>
      <Toggle id={row('starts')} label={t('set.projects.starts')} hint={t('set.projects.startsHint')} checked={!!saved()}
        onChange={(on) => save(on ? { choice: props.starts.choice, access: props.starts.access } : undefined)} />
      <Show when={saved()}>
        {(own) => (
          <>
            <Opt id={row('starts-model')} label={t('set.projects.startsModel')}>
              <ModelMenu options={props.starts.options} choice={availableChoice(props.starts.options, own().choice)} onChoice={(choice) => void save({ ...own(), choice })} />
            </Opt>
            <Opt id={row('starts-access')} label={t('set.projects.startsAccess')} hint={t(`set.permissions.${own().access}.line`)}>
              <PickMenu id={`${row('starts-access')}-pick`} label={t('set.projects.startsAccess')} value={own().access}
                options={accessChoices(own().access).map((m): [PermissionMode, string, string] => [m, t(`access.level.${m}`), t(`set.permissions.${m}.line`)])}
                onPick={(access) => save({ ...own(), access })} />
            </Opt>
          </>
        )}
      </Show>
      <Show when={error()}><p class="note err" role="alert">{fromEngine(error())}</p></Show>
    </>
  );
}

function Body(props: { project: Project; starts?: Starts; onProof: (p: ProofView) => void }) {
  const [proof, setProof] = createSignal<ProofView>();
  createEffect(() => { const read = proof(); if (read) props.onProof(read); });
  // Unsent text in the proof editor is kept per project and blocks an unattended install, like the goal on the start screen.
  const proofKey = () => `proof.${props.project.id}`;
  const unsent = kept(proofKey());
  const [editing, setEditing] = createSignal(unsent !== '');
  const [draft, setDraft] = createSignal(unsent);
  useDraft(() => editing());
  onCleanup(() => release(proofKey()));
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let gone = false;
  onCleanup(() => (gone = true));
  const id = () => props.project.id;

  onMount(() => {
    api.projectProof(id()).then((p) => !gone && setProof(p), (err) => !gone && setError(errorText(err)));
  });

  const run = async (work: () => Promise<void>) => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (err) {
      if (!gone) setError(errorText(err));
    } finally {
      if (!gone) setBusy(false);
    }
  };
  const confirm = (commands: string[]) =>
    run(async () => {
      const next = await api
        .projectProofConfirm(id(), commands, proof()?.setup ?? [], proof()?.declared ?? [])
        .catch(async (err) => {
          // The project's files moved on since the list was shown: drop the edit and show the new list and setup, in full,
          // before anything is confirmed. Edit starts again from them, so a draft never goes out against a list not seen.
          const latest = await api.projectProof(id()).catch(() => undefined);
          if (latest && !gone) {
            const seen = proof();
            const moved = JSON.stringify([seen?.declared, seen?.setup]) !== JSON.stringify([latest.declared, latest.setup]);
            setProof(latest);
            if (moved) {
              setEditing(false);
              keep(proofKey(), '');
            }
          }
          throw err;
        });
      if (gone) return;
      setProof(next);
      setEditing(false);
      keep(proofKey(), '');
    });
  const [paused, setPaused] = createSignal(Boolean(props.project.paused));
  createEffect(() => setPaused(Boolean(props.project.paused)));
  const togglePause = async (on: boolean) => {
    let saved = false;
    await run(async () => {
      const next = await api.projectPause(id(), on);
      if (!gone) setPaused(Boolean(next.paused));
      saved = true;
    });
    return saved;
  };
  // Standing goals: the one switch that lets Faber start a fix by itself, with the day's limit always in view.
  const [goals, setGoals] = createSignal<GoalsView>();
  const [goalsError, setGoalsError] = createSignal<string>();
  onMount(() => {
    api.projectGoals(id()).then((g) => !gone && setGoals(g), (err) => !gone && setGoalsError(errorText(err)));
  });
  const goalsAuto = async (on: boolean) => {
    let saved = false;
    await run(async () => {
      const next = await api.projectGoalsAuto(id(), on);
      if (!gone) setGoals(next);
      saved = true;
    });
    return saved;
  };
  const goalsHint = () => {
    const g = goals();
    if (g) return t('set.projects.goalsHint', { cap: money(g.capUsd, 0), spent: money(g.spentUsd) });
    // A read that failed says why in the row, instead of a switch that stays off and says nothing.
    const failed = goalsError();
    return failed ? fromEngine(failed) : undefined;
  };

  const checksHint = () => {
    const p = proof();
    if (!p) return t('projects.status.reading');
    if (p.commands.length === 0) return t('set.projects.noChecks');
    return `${proofCount(p)} · ${p.confirmed ? t('projects.proof.confirmed') : t('projects.proof.unconfirmed')}`;
  };
  const row = (name: string) => `pset-${props.project.id}-${name}`;

  return (
    <div class="pset-body" ref={animateList}>
      <Show when={error()}>
        <p class="note err" role="alert">{fromEngine(error())}</p>
      </Show>
      <Toggle
        id={row('pause')}
        label={t('set.projects.pause')}
        hint={t('set.projects.pauseDesc')}
        checked={paused()}
        disabled={busy()}
        onChange={togglePause}
      />
      <RuleRows project={props.project} />
      <Show when={props.starts}>{(starts) => <StartRows project={props.project} starts={starts()} />}</Show>
      <Toggle
        id={row('goals')}
        label={t('set.projects.goals')}
        hint={goalsHint()}
        more={[t('set.projects.goalsDesc'), t('set.projects.goalsTech')]}
        checked={goals()?.auto === true}
        disabled={!goals()}
        onChange={goalsAuto}
      />
      <div class="pset-checks" data-testid="pset-checks" ref={animateList}>
        <Opt id={row('checks')} label={t('set.projects.checks')} hint={checksHint()} more={[t('projects.proof.desc')]}>
          <Show when={proof()}>
            {(p) => (
              <span class="pset-acts">
                <Show when={!p().confirmed && p().commands.length > 0 && !editing()}>
                  <button type="button" class="btn primary" data-testid="proof-confirm" disabled={busy()} onClick={() => void confirm(p().declared.length ? p().declared : p().commands)}>
                    {t('projects.proof.confirm')}
                  </button>
                </Show>
                <Show when={!editing()}>
                  <button type="button" class="btn" data-testid="proof-edit" disabled={busy()} onClick={() => { setDraft(p().commands.join('\n')); setEditing(true); }}>
                    {t('projects.proof.edit')}
                  </button>
                </Show>
              </span>
            )}
          </Show>
        </Opt>
        <Show when={proof()}>
          {(p) => (
            <div class="st-extra" ref={animateList}>
              <Show when={p().changed}>
                <p class="hint" role="status">{t('projects.proof.changed')}</p>
              </Show>
              <Show
                when={editing()}
                fallback={
                  // Confirm is pressable only while the list and the setup it sends are on screen; a confirmed list may fold.
                  <Show when={p().commands.length > 0}>
                    <Show when={p().confirmed} fallback={<ProofList proof={p()} />}>
                      <More label={t('projects.proof.view')} open={t('projects.proof.hide')}>
                        <ProofList proof={p()} />
                      </More>
                    </Show>
                  </Show>
                }
              >
                <ProofList proof={p()} setupOnly />
                <label class="sr-only" for={`proof-draft-${id()}`}>{t('projects.proof.edit.label')}</label>
                <textarea
                  id={`proof-draft-${id()}`}
                  class="field proof-draft"
                  data-testid="proof-draft"
                  rows={Math.min(10, Math.max(3, draft().split('\n').length))}
                  value={draft()}
                  onInput={(e) => (setDraft(e.currentTarget.value), keep(proofKey(), e.currentTarget.value))}
                />
                <span class="pset-acts">
                  <button type="button" class="btn primary" data-testid="proof-save" disabled={busy()} onClick={() => void confirm(draft().split('\n').map((l) => l.trim()).filter(Boolean))}>
                    {t('projects.proof.save')}
                  </button>
                  <button type="button" class="btn" disabled={busy()} onClick={() => (setEditing(false), keep(proofKey(), ''))}>
                    {t('projects.proof.cancel')}
                  </button>
                </span>
              </Show>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

// What the engine accepts (engine-core/src/project_guard.rs): a higher number would be cut to these.
const MAX_CONCURRENT = 16;
const MAX_REVIEWS = 20;

/** The project's rules, each a row of its own. The engine replaces the whole record, so a save carries every rule; saves go one
 * at a time, each built from what the one before stored, so two quick changes both stay. */
function RuleRows(props: { project: Project }) {
  const [limits, setLimits] = createSignal<ProjectLimits>(props.project.limits ?? {});
  createEffect(() => setLimits(props.project.limits ?? {}));
  const [error, setError] = createSignal<string>();
  const inTurn = inOrder();
  const save = (change: ProjectLimits) => inTurn(async () => {
    setError(undefined);
    try {
      // A rule that is off leaves the record.
      const next = Object.fromEntries(Object.entries({ ...limits(), ...change }).filter(([, on]) => on)) as ProjectLimits;
      setLimits((await api.projectLimits(props.project.id, next)).limits ?? {});
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  });
  const row = (name: string) => `pset-${props.project.id}-${name}`;
  const upTo = (max: number) => [['0', t('set.projects.noLimit'), ''], ...Array.from({ length: max }, (_, i) => [`${i + 1}`, `${i + 1}`, ''])] as [string, string, string][];
  return (
    <>
      <Toggle id={row('propose')} label={t('set.projects.rulesProposal')} hint={t('set.projects.rulesProposalHint')}
        checked={limits().proposeBeforeStart === true} onChange={(on) => save({ proposeBeforeStart: on })} />
      <Toggle id={row('publish')} label={t('set.projects.rulesPublish')} hint={t('set.projects.rulesPublishHint')} more={t('set.projects.rulesCoverage')}
        checked={limits().requirePublishApproval === true} onChange={(on) => save({ requirePublishApproval: on })} />
      <Opt id={row('concurrent')} label={t('set.projects.rulesConcurrent')} hint={t('set.projects.rulesConcurrentHint')}>
        <PickMenu id={`${row('concurrent')}-pick`} label={t('set.projects.rulesConcurrent')} value={`${limits().maxConcurrent ?? 0}`}
          options={upTo(MAX_CONCURRENT)} onPick={(n) => save({ maxConcurrent: Number(n) })} />
      </Opt>
      <Opt id={row('reviews')} label={t('set.projects.rulesReviews')} hint={t('set.projects.rulesReviewsHint')}>
        <PickMenu id={`${row('reviews')}-pick`} label={t('set.projects.rulesReviews')} value={`${limits().maxPendingReviews ?? 0}`}
          options={upTo(MAX_REVIEWS)} onPick={(n) => save({ maxPendingReviews: Number(n) })} />
      </Opt>
      <Show when={error()}><p class="note err" role="alert">{fromEngine(error())}</p></Show>
    </>
  );
}
