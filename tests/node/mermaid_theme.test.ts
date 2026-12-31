import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mermaidDocument } from '../../ui/visual-mermaid.ts';

test('a diagram is drawn again when the look goes from dark to light, and only then', async () => {
  const script = [...mermaidDocument('flowchart LR\nA-->B').matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
  const themes: string[] = [];
  const mermaid = { initialize: (o: { theme: string }) => themes.push(o.theme), render: () => Promise.resolve({ svg: '<svg/>' }) };
  const parent = {};
  let scheme = 'dark';
  let hear: (event: unknown) => void = () => {};
  const document = { documentElement: {}, getElementById: () => ({ textContent: 'flowchart LR', hidden: false, innerHTML: '' }) };
  new Function('window', 'document', 'mermaid', 'parent', 'getComputedStyle', 'addEventListener', script)(
    { mermaid }, document, mermaid, parent, () => ({ colorScheme: scheme }), (_: string, listener: typeof hear) => { hear = listener; });
  const theme = () => hear({ source: parent, data: { type: 'faber-view-theme' } });
  theme();
  scheme = 'light';
  theme();
  assert.deepEqual(themes, ['dark', 'default']);
});
