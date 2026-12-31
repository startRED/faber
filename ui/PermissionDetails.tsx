import { createMemo, For, Match, Show, Switch } from 'solid-js';
import type { Permission } from './api.ts';
import { t } from './i18n.ts';
import { changeOf } from './worklog.ts';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const raw = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '';
/** Control, format and line-separator characters (direction marks, zero-width, soft hyphen) show as <U+XXXX>; tabs, line breaks and the ones that build one emoji stay. */
export const visible = (value: string): string => value.replace(/\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*|[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu, c => /^\p{Extended_Pictographic}/u.test(c) || c === '\t' || c === '\n' || c === '\r' ? c : `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`);
const argument = (value: unknown): string => {
  const v = raw(value);
  return !v || /[\s"'\\]/.test(v) ? JSON.stringify(v) : v;
};
/** A native file change's files (keyed by path, or listed with one), since the lines alone carry none: where a move goes, a
 * deletion marked like a removed line, and the whole folder the patch asks to write in. */
const files = (input: Record<string, unknown>): string => {
  const each: Record<string, unknown>[] = Array.isArray(input.changes) ? input.changes.map(object) : Object.entries(object(input.changes)).map(([path, change]) => ({ ...object(change), path }));
  const named = each.filter((change) => text(change.path)).map((change) => {
    const kind = object(change.kind);
    const target = text(kind.move_path) || text(change.move_path);
    const gone = [kind.type, change.kind, change.type].includes('delete') || 'delete' in change;
    return `${gone ? '− ' : ''}${text(change.path)}${target ? ` → ${target}` : ''}`;
  });
  const folder = text(input.grantRoot);
  return [...named, ...(folder ? [`${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}*`] : [])].join('\n');
};
/** A new or deleted file comes with its whole text where an update has a diff, whatever that text begins with. */
const readable = (changes: unknown): unknown => (Array.isArray(changes) ? changes.map((change) => {
  const { kind, diff } = object(change);
  const type = object(kind).type;
  return (type === 'add' || type === 'delete') && typeof diff === 'string' ? { [type]: { content: diff } } : change;
}) : changes);
/** The engine asks every time for a patch that does not list its files, or that asks for a folder (`unnamedFiles`, `asksFolder`). */
const alwaysAsked = (input: Record<string, unknown>): boolean => {
  const { changes, grantRoot } = input;
  return (grantRoot ?? null) !== null || !Array.isArray(changes) || !changes.length || changes.some((change) => !text(object(change).path));
};
/** The host a network approval is for, shown whether or not a command comes with it. */
const network = (value: unknown): string => {
  const c = object(value);
  return text(c.host) ? page(`${text(c.protocol) ? `${text(c.protocol)}://` : 'https://'}${text(c.host)}`) : raw(value);
};
/** A page address with its ASCII host added when it holds look-alike letters, so it cannot pass for another site. */
const page = (value: string): string => {
  try {
    const host = new URL(value).hostname;
    return /[^\x20-\x7e]/.test(value) ? `${value}\n(${host})` : value;
  } catch { return value; }
};

/** Every path a file change names, a move's target included. */
const changedPaths = (input: Record<string, unknown>): unknown[] => {
  const changes = input.changes ?? input;
  const each = Array.isArray(changes) ? changes : Object.values(object(changes));
  return [input.grantRoot, ...(Array.isArray(changes) ? [] : Object.keys(object(changes))),
    ...each.map(object).flatMap((change) => [change.path, change.move_path, object(change.kind).move_path])];
};

/** Read the original request at the card boundary; unknown fields stay available in a disclosure. */
export function permissionDescription(permission: Permission) {
  const { tool, input } = permission;
  const i = object(input);
  const command = ['Bash', 'PowerShell', 'command'].includes(tool);
  const file = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'fileChange'].includes(tool);
  const mcp = tool.startsWith('mcp__');
  return {
    title: t(command ? 'ask.command' : file ? 'ask.file' : tool === 'WebFetch' ? 'ask.page' : mcp ? 'ask.mcp' : 'ask.other', { tool }),
    note: text(i.reason) || text(i.description),
    body: command ? [Array.isArray(i.command) ? i.command.map(argument).join(' ') : text(i.command) || text(input), i.networkApprovalContext ? network(i.networkApprovalContext) : ''].filter(Boolean).join('\n') : file ? text(i.file_path) || text(i.path) || text(i.notebook_path) || files(i) : page(text(i.url)),
    cwd: text(i.cwd), command, file, mcp, unprotected: tool === 'command' && i.outsideSandbox === true,
    // The tool's name does not say what is asked, so no "Always" answers it (engine `asked_every_time`).
    everyTime: (tool === 'command' && i.outsideSandbox === true) || tool === 'permissions' || tool === 'call_mcp_tool' || tool.endsWith('__elicitation')
      || (tool === 'fileChange' && alwaysAsked(i))
      || (file && (tool === 'fileChange' ? changedPaths(i) : [i.file_path, i.path, i.notebook_path]).some((p) => /(^|[\\/])(\.claude|\.mcp\.json|\.codex|\.agents|\.git)[. ]*([\\/]|$)/i.test(text(p)))),
  };
}

/** The program Codex runs every command through on Windows, apart from the command itself. Both stay on the card. */
const LAUNCHER = /^(?:"[^"\n]+\\(?:pwsh|powershell)\.exe"|[^\s"]+\\(?:pwsh|powershell)\.exe)(?: -(?:NoProfile|NoLogo|NonInteractive))* -Command (?=\S)/i;

/** Edits show their proposed lines before permission is given. */
export function PermissionDetails(props: { permission: Permission }) {
  const d = () => permissionDescription(props.permission);
  const change = createMemo(() => changeOf({ id: props.permission.requestId, name: props.permission.tool, input: props.permission.tool === 'fileChange' ? readable(object(props.permission.input).changes ?? props.permission.input) : props.permission.input }));
  const launcher = () => (d().command && LAUNCHER.exec(d().body)?.[0]) || '';
  const parts = () => props.permission.tool.split('__');
  return (
    <>
      <b>{visible(d().title)}</b>
      <Show when={d().unprotected}><p class="note" data-testid="ask-unprotected">{t('ask.unprotected')}</p></Show>
      <Show when={d().note}><p class="note permission-reason">{visible(d().note)}</p></Show>
      <Show when={d().cwd}><p class="note permission-path">{t('ask.cwd')}: {visible(d().cwd)}</p></Show>
      <Switch>
        <Match when={d().mcp}>
          <dl class="permission-tool">
            <dt>{t('ask.server')}</dt><dd>{visible(parts()[1] ?? '')}</dd>
            <dt>{t('ask.tool')}</dt><dd>{visible(parts().slice(2).join('__'))}</dd>
          </dl>
          <pre class="permission-body" tabindex="0">{visible(raw(props.permission.input).slice(0, 1000))}{raw(props.permission.input).length > 1000 ? `\n${t('ask.more')}` : ''}</pre>
          <details><summary>{t('ask.arguments')}</summary><pre tabindex="0">{visible(raw(props.permission.input))}</pre></details>
        </Match>
        <Match when={d().body}><pre class="permission-body" tabindex="0"><Show when={launcher()}><span class="permission-launcher">{visible(launcher())}</span></Show>{visible(d().body.slice(launcher().length))}</pre></Match>
        <Match when={!d().command && !d().file && props.permission.tool !== 'WebFetch' && raw(props.permission.input)}>
          <pre class="permission-body" tabindex="0">{visible(raw(props.permission.input).slice(0, 1000))}{raw(props.permission.input).length > 1000 ? `\n${t('ask.more')}` : ''}</pre>
        </Match>
      </Switch>
      <Show when={d().file}>
        <Show when={change()} fallback={<p class="note">{t('ask.noPreview')}</p>}>
          {(changed) => <details class="permission-changes" open>
            <summary>{t('ask.changes')}</summary>
            <pre class="permission-diff" tabindex="0"><For each={changed().lines}>{line => <span classList={{ add: line.added, del: !line.added }}>{line.added ? '+' : '−'} {visible(line.text)}{'\n'}</span>}</For></pre>
          </details>}
        </Show>
      </Show>
      <Show when={!d().mcp}>
        <details class="permission-raw"><summary>{t('ask.details')}</summary><pre tabindex="0">{visible(raw(props.permission.input))}</pre></details>
      </Show>
    </>
  );
}
