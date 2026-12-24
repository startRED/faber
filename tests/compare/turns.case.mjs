// Turns of every AI, replayed from recordings.
const SKY = 'In one sentence: why is the sky blue?';
const send = (vendor, text, more = {}) => ({ cmd: 'send', args: { req: { area: 'chat', text, choice: { vendor }, ...more } } });

export default [
  {
    name: 'claude-chat', clis: ['claude', 'codex'],
    steps: [
      { use: { claude: 'claude/chat.jsonl' } },
      { ...send('claude', SKY), save: { c: '' } },
      { idle: true },
      { cmd: 'open', args: { id: '$c' } },
      { cmd: 'conversation', args: { id: '$c' } },
      { cmd: 'state' },
    ],
  },
];
