import { Lexer } from 'marked';
import { api, type Conversation, type Message } from '../../ui/api.ts';
import { appWith, settle } from './app-with.ts';
import { check, equal, ok } from './check.ts';

// An open chat gets up to 30 pieces of text a second, each one a new value for the whole conversation.
check('still answers: while one is written, the answers above it are not read again', async () => {
  const now = Date.now();
  const message = (id: string, role: Message['role'], text: string, status: Message['status'] = 'done'): Message => ({ id, role, text, status, at: now });
  const old = Array.from({ length: 5 }, (_, i) => [message(`q${i}`, 'user', 'Go on'), message(`a${i}`, 'assistant', `Finished answer ${i}, with **strong** words.`)]).flat();
  const conversation = { id: 'still', title: 'Still', area: 'chat', messages: [...old, message('q', 'user', 'And now?'), message('a', 'assistant', 'New', 'streaming')] } as Conversation;
  const before = { lex: Lexer.prototype.lex, visualAnswers: api.visualAnswers };
  const read: string[] = [];
  Lexer.prototype.lex = function (text) { read.push(text); return before.lex.call(this, text); };
  api.visualAnswers = async () => [];
  const app = await appWith(['claude'], conversation);
  try {
    // The drawings of a chat are asked for a moment after it opens.
    await settle(400);
    ok(read.some((text) => text.startsWith('Finished answer 0')), 'the old answers were drawn');
    read.length = 0;
    for (let n = 1; n <= 5; n++) {
      app.tell({ type: 'message', conversationId: 'still', message: message('a', 'assistant', `New ${'word '.repeat(n)}`, 'streaming') });
      await settle(20);
    }
    ok(app.host.textContent!.includes('New word word word word word'), 'the new words are on screen');
    ok(read.some((text) => text.startsWith('New')), 'the answer being written is read');
    equal(read.filter((text) => text.startsWith('Finished')).length, 0, 'no finished answer is read again');
  } finally {
    app.close();
    Lexer.prototype.lex = before.lex;
    api.visualAnswers = before.visualAnswers;
  }
});
