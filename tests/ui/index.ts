// Loaded by ui/main.tsx only in a test build (`vite build --mode test`); a production build never contains it.
//
// - `window.__faberChecks()` runs every check in this folder and returns `{ name, ok, message, ms }` for each.
// - `window.__faberText(key, vars, language)` is the screen's own translation, so screen scenarios find elements by role
//   and translated name and never write a sentence of their own.
// - `window.__faberMojibake(text)` is the UX sentinel's T1: why a text is garbled, or nothing (tests/ux/mojibake.ts).
// - When the shell opened the page as `index.html?checks` (it does that when it was started with `FABER_CHECKS_OUT`),
//   main starts the checks after its shared bootstrap, without mounting App; their result goes to `report_checks`, which writes that file and
//   ends the app. No DevTools port is involved.

import { LANGUAGES, t } from '../../ui/i18n.ts';
import type { Key } from '../../ui/locales/en.ts';
import { invoke } from '../../ui/shell.ts';
import { runAll, type Result } from './check.ts';
import { mojibake } from '../ux/mojibake.ts';
import { crash, progress, report } from './crash.ts';
import { ignoreSystemMotion } from './system-motion.ts';
import './appearance.check.ts';
import './thread-stall.check.ts';
import './check.check.ts';
import './composer.check.ts';
import './commands-words.check.ts';
import './find-words.check.ts';
import './control.check.ts';
import './profile.check.ts';
import './sidebar-navigation.check.ts';
import './kept-rows.check.ts';
import './sidebar-results.check.ts';
import './details.check.ts';
import './shown-true.check.ts';
import './background.check.ts';
import './prompt-history.check.ts';
import './money-words.check.ts';
import './plain-errors.check.ts';
import './connect-more.check.ts';
import './contextmenu.check.ts';
import './rewind.check.ts';
import './pin.check.ts';
import './archived-list.check.ts';
import './chat-groups.check.ts';
import './hole.check.ts';
import './effort.check.ts';
import './auto-effort.check.ts';
import './first-frame.check.ts';
import './file-at-line.check.ts';
import './page-source.check.ts';
import './text-look.check.ts';
import './follow.check.ts';
import './pr-tab.check.ts';
import './plumbing.check.ts';
import './donecard.check.ts';
import './foot.check.ts';
import './waits.check.ts';
import './livework.check.ts';
import './checks.check.ts';
import './changes.check.ts';
import './commit.check.ts';
import './answer-changes.check.ts';
import './project-memory.check.ts';
import './project-skills.check.ts';
import './goals.check.ts';
import './optimistic.check.ts';
import './visual-answers.check.ts';
import './reply-media.check.ts';
import './before-after.check.ts';
import './project-map.check.ts';
import './project-rules.check.ts';
import './reply-web-media.check.ts';
import './visual-pieces.check.ts';
import './show-view.check.ts';
import './mcp-apps.check.ts';
import './commands.check.ts';
import './terminal.check.ts';
import './idle.check.ts';
import './i18n.check.ts';
import './inbox.check.ts';
import './keepgoing.check.ts';
import './interactions.check.ts';
import './antigravity-mark.check.ts';
import './models.check.ts';
import './mojibake.check.ts';
import './motion.check.ts';
import './sidebar-exit.check.ts';
import './appear.check.ts';
import './nudge.check.ts';
import './look.check.ts';
import './notes.check.ts';
import './opening.check.ts';
import './palette.check.ts';
import './find.check.ts';
import './search-messages.check.ts';
import './review-answer.check.ts';
import './run.check.ts';
import './point-and-ask.check.ts';
import './shortcuts.check.ts';
import './terminal-sessions.check.ts';
import './review-motion.check.ts';
import './running.check.ts';
import './settings.check.ts';
import './shell.check.ts';
import './projects.check.ts';
import './pace.check.ts';
import './auto-learned.check.ts';
import './plan.check.ts';
import './plan-map.check.ts';
import './reply-cards.check.ts';
import './question.check.ts';
import './permissions.check.ts';
import './selfchange.check.ts';
import './quiet.check.ts';
import './steps.check.ts';
import './agents.check.ts';
import './site.check.ts';
import './run-app.check.ts';
import './site-tabs.check.ts';
import './browse-bench.check.ts';
import './skills.check.ts';
import './kits.check.ts';
import './mcp-servers.check.ts';
import './own-skills.check.ts';
import './catalog.check.ts';
import './plugins.check.ts';
import './worklog.check.ts';
import './quota.check.ts';
import './recents.check.ts';
import './setup.check.ts';
import './sign-in-card.check.ts';
import './styles.check.ts';
import './grammar.check.ts';
import './lighter.check.ts';
import './continue.check.ts';
import './mention.check.ts';
import './slash.check.ts';
import './quick-question.check.ts';
import './save-error.check.ts';
import './steer.check.ts';
import './edit-queued.check.ts';
import './stop-helpers.check.ts';
import './thread.check.ts';
import './results.check.ts';
import './faber-act.check.ts';
import './one-place.check.ts';
import './viewer.check.ts';
import './tutorial.check.ts';
import './unsent.check.ts';
import './context.check.ts';
import './tools-line.check.ts';
import './approve-plan.check.ts';
import './sent.check.ts';
import './research.check.ts';
import './calm.check.ts';
import './homes.check.ts';
import './update.check.ts';
import './scenes.check.ts';
import './icons.check.ts';

type Vars = Record<string, string | number>;

declare global {
  interface Window {
    __faberChecks: () => Promise<Result[]>;
    __faberChecksFilter?: string;
    __faberText: (key: string, vars?: Vars, language?: string | null) => string;
    __faberMojibake: (text: string) => string | undefined;
    __faberInvoke: typeof invoke;
  }
}

const fill = (text: string, vars: Vars) => text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all));

/** The text for `key`: in the language on screen, or in another one when a scenario asks for it. */
function textFor(key: string, vars: Vars = {}, language?: string | null): string {
  if (!language) return t(key as Key, vars);
  const messages = LANGUAGES.find((l) => l.code === language)?.messages;
  if (!messages) throw new Error(`no language ${language}`);
  const entry = messages[key as Key];
  if (entry === undefined) throw new Error(`no text ${key} in ${language}`);
  if (typeof entry === 'string') return fill(entry, vars);
  return fill(new Intl.PluralRules(language).select(Number(vars.n ?? 0)) === 'one' ? entry.one : entry.other, vars);
}

window.__faberChecks = runAll;
window.__faberText = textFor;
// The screen scenarios ask the app's commands through the screen's own door, whichever shell draws it.
window.__faberInvoke = invoke;
window.__faberMojibake = mojibake;

/** Called by main after the look and global context-menu host are ready; imports alone never start checks. */
export async function runChecksOnBoot(): Promise<void> {
  try {
    await ignoreSystemMotion();
    const filter = new URLSearchParams(location.search).get('filter') ?? window.__faberChecksFilter;
    report(await runAll(progress, filter));
  } catch (error: unknown) {
    crash(String(error));
  }
}

import './agent-ask.check.ts';
import './lesson.check.ts';
import './team.check.ts';
import './voice.check.ts';
import './instructions.check.ts';
import './local-models.check.ts';
import './still-answers.check.ts';
import './opened-servers.check.ts';
import './project-atlas.check.ts';
