import { createComponent, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { toolsUsed } from '../../src/shared/tools_used.ts';
import type { Message, ToolUse } from '../../ui/api.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { UsedRow } from '../../ui/ToolsLine.tsx';
import { toolRow } from '../../ui/worklog.ts';
import { check, deepEqual, equal, ok } from './check.ts';

check('opened servers: one the AI opened by itself is named with why, and its calls as the tools they are', () => {
  useLanguage('en');
  const open: ToolUse = { id: 'o', name: 'McpServer', input: { open: 'own-shop', why: 'to read the stock' }, ok: true };
  const call: ToolUse = { id: 'c', name: 'McpServer', input: { server: 'shop', tool: 'list_orders', arguments: {} }, ok: true };
  const message: Message = { id: 'm', role: 'assistant', at: 0, status: 'done', text: '', tools: [open, call] };
  const root = document.createElement('ul');
  document.body.append(root);
  const dispose = render(() => toolsUsed([message]).map((row) => createComponent(UsedRow, { row })) as unknown as JSX.Element, root);
  try {
    const text = root.textContent ?? '';
    equal(root.querySelectorAll('li').length, 2);
    ok(text.includes('to read the stock') && text.includes(t('tools.opened')), text);
    deepEqual([toolRow(open, true).label, toolRow(open, true).detail], [t('step.serverOpen', { name: 'shop' }), 'to read the stock']);
    ok(!/McpServer/.test(text + toolRow(call, true).label), 'never the name of the tool inside');
  } finally { dispose(); root.remove(); }
});
