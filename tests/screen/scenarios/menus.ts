// Ported from testkit/src/screen/menus.rs: the composer's menus.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ask, claudeChat, ensure, equal, eventually, invoke, QUESTION, type Scenario, selectModel, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const NEXT = 'What about daylight?';
const MODEL = 'claude-sonnet-5-6';

type Saved = { messages: Array<{ text?: string; status?: string; model?: string }>; sessions: { claude?: string } };

export const scenarios: Scenario[] = [
  {
    name: 'composer redesign: sending immediately after a model change keeps both answers',
    async run(ctx) {
      startSettings(ctx, 'pt-BR');
      const launch = claudeChat();
      const original = readFileSync(launch.recording!, 'utf8');
      const split = original.indexOf('\n');
      const [input, output] = [original.slice(0, split), original.slice(split + 1)];
      const session = (JSON.parse(output.split('\n')[0]!) as { msg: { session_id: string } }).msg.session_id;
      const next = JSON.parse(input) as { msg: { _faberStart?: object; message: { content: string } } };
      next.msg._faberStart = { '--resume': session, '--model': MODEL };
      next.msg.message.content = NEXT;
      const answer = output.replaceAll('Sunlight', 'Daylight').replaceAll('claude-haiku-5-5', MODEL);
      const recording = path.join(ctx.sandbox.data, 'switch.jsonl');
      writeFileSync(recording, `${original.trimEnd()}\n${JSON.stringify(next)}\n${answer}`);
      const app = await ctx.launch({ ...launch, recording });
      const { page } = app;
      const chats = async () => {
        const state = await invoke<{ conversations: Array<{ id: string; area: string }> }>(page, 'state');
        return state.conversations.filter((c) => c.area === 'chat').map((c) => c.id);
      };
      await selectModel(page, 'Claude Haiku');
      await ask(page, QUESTION);
      await page.waitVisible(css('article.ai .actions'));
      await page.waitVisible(css('article.ai .md').hasText('Sunlight'));
      const first = await chats();
      equal(first.length, 1, 'one initial chat');
      const id = first[0]!;
      await selectModel(page, 'Claude Sonnet');
      await ask(page, NEXT);
      await page.waitVisible(css('article.ai .md').hasText('Daylight'));
      await page.waitCount(css('article.ai .actions'), 2);
      equal(JSON.stringify(await chats()), JSON.stringify(first), 'the same single chat after switching');
      const file = path.join(ctx.sandbox.data, 'conversations', `${id}.json`);
      const read = () => JSON.parse(readFileSync(file, 'utf8')) as Saved;
      await eventually('the second answer to finish saving', 5000, () => {
        try {
          return read().messages[3]?.status === 'done';
        } catch {
          return false;
        }
      });
      const saved = read();
      const [q1, a1, q2, a2] = saved.messages;
      equal(saved.messages.length, 4, 'two saved exchanges');
      ensure(q1?.text === QUESTION && a1?.text?.includes('Sunlight') && q2?.text === NEXT && a2?.model === MODEL && a2.text?.includes('Daylight') && saved.sessions.claude === session,
        'the saved chat did not keep both exchanges on the original session');
      await ctx.shot(app, 'composer-change-model');
      await ctx.close(app);
    },
  },
];
