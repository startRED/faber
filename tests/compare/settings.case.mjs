// Every setting, alone and refused, and the appearance.
const save = (patch, more = {}) => ({ cmd: 'save_settings', args: { patch }, ...more });
const refused = (patch) => save(patch, { bad: true });
const either = (patch) => save(patch, { either: true });

export default [
  {
    name: 'each-one',
    steps: [
      save({}),
      ...['ask', 'acceptEdits', 'plan', 'auto', 'dontAsk'].map((permissions) => save({ permissions })), refused({ permissions: 'all' }),
      ...['userHooks', 'notifications', 'notificationSound', 'tutorialDone', 'keepAwake', 'resumeInterrupted', 'autostart', 'strongerWhenStuck', 'previews', 'faberTrust', 'seeOtherWindows', 'showAssumptions', 'mcpApps', 'extensionDevMode', 'extensionReload']
        .flatMap((name) => [save({ [name]: true }), save({ [name]: false }), refused({ [name]: 'yes' })]),
      ...['off', 'cached', 'live'].map((webSearch) => either({ webSearch })), ...['default', 'auto', 'concise', 'detailed', 'none'].map((reasoningSummary) => either({ reasoningSummary })),
      ...['default', 'short', 'explained', 'own'].map((replyStyle) => either({ replyStyle })), save({ replyStyleText: '  Answer in\n\nverse. ' }), save({ replyStyleText: 'x'.repeat(5000) }),
      ...['en', 'pt-BR', 'es', 'fr', 'de', 'system', 'xx'].map((language) => either({ language })),
      ...['done', 'skipped'].map((setup) => either({ setup })), ...['beginner', 'experienced'].map((experience) => either({ experience })), ...['chat', 'browser', 'tools'].map((profile) => either({ profile })),
      save({ userName: '  Ana  Maria ' }), save({ userName: '' }), either({ userName: 'x'.repeat(300) }),
      save({ defaultModel: { vendor: 'claude', model: 'opus', effort: 'high' } }), save({ defaultModel: { vendor: 'auto' } }), either({ defaultModel: { vendor: 'nobody' } }), refused({ defaultModel: { model: 'opus' } }),
      save({ blockedHosts: ['Example.com', 'example.com', ' ads.example.org '] }), either({ blockedHosts: ['not a host'] }), save({ blockedHosts: [] }),
      save({ automationsOff: ['resume'] }), save({ programsOutOfReach: ['Notes.exe', 'notes.exe', ' x '] }), save({ programsOutOfReach: [] }),
      either({ terminalShell: 'powershell' }), either({ terminalShell: 'nope' }), either({ terminalFontSize: 18 }), either({ terminalFontSize: 200 }), either({ terminalScrollback: 100 }), either({ terminalScrollback: 9_000_000 }),
      either({ dictation: { language: 'pt' } }), either({ browserExtensions: [{ folder: '$world\\ext', enabled: true }] }), either({ somethingNew: 1 }),
      { cmd: 'settings' }, { cmd: 'forget_auto_learned' },
      { restart: true, engine: 'other' }, { cmd: 'settings' }, { cmd: 'state' },
    ],
  },
  {
    name: 'appearance',
    steps: [
      { cmd: 'preview_look', args: { appearance: { base: 'sala' } } }, { cmd: 'preview_look', args: { appearance: { base: 'sala', accent: '#5e6ad2', textSize: 16, corners: 0, density: 1.2 } }, either: true },
      { cmd: 'preview_look', args: { appearance: { base: 'sala', colors: { ink: '#111111', bg: '#121212' } } }, either: true }, { cmd: 'preview_look', args: { appearance: { base: 'nowhere' } }, either: true },
      { cmd: 'preview_look', args: { appearance: { accent: 'red' } }, either: true }, { cmd: 'preview_look', args: { appearance: { textSize: 900 } }, either: true },
      save({ appearance: { base: 'sala', accent: '#ff8800', motion: 'reduced' } }, { either: true }), save({ appearance: { base: 'sala', accent: 'nope' } }, { either: true }),
      save({ appearance: { base: 'sala', textSize: 18, effects: { glow: false } } }, { either: true }),
      { cmd: 'save_theme', args: { appearance: { base: 'sala' }, name: 'My theme: "one"' }, either: true }, { cmd: 'save_theme', args: { appearance: { base: 'sala' }, name: '' }, either: true },
      { cmd: 'open_theme' }, { cmd: 'state' },
    ],
  },
  {
    name: 'the-app-itself',
    steps: [
      { cmd: 'notes_seen' }, { cmd: 'save_notes_seen', args: { id: 12 } }, { cmd: 'notes_seen' }, { cmd: 'save_notes_seen', args: { id: -1 }, bad: true },
      { cmd: 'set_clock', args: { utcOffset: -10800 } }, { cmd: 'quota_attention', args: { visible: true, focused: true } }, { cmd: 'draft_dirty', args: { dirty: true } }, { cmd: 'game_in_front' },
      { cmd: 'set_shell_texts', args: { texts: { open: 'Abrir', quit: 'Sair', running: { one: '{n} em andamento', other: '{n} em andamento' }, needsYou: { one: ', {n} precisa', other: ', {n} precisam' }, notify: '{title} precisa de você', notifyMany: '{title}: {n}' } } },
      { cmd: 'set_shell_texts', args: { texts: { open: 5 } }, bad: true },
      { cmd: 'update_status' }, { cmd: 'update_check', bad: true }, { cmd: 'update_restart', bad: true },
      ...['general', 'catalog', 'voice'].map((panel) => ({ cmd: 'show_panel', args: { panel } })), { cmd: 'show_panel', args: { panel: 'nowhere' }, bad: true },
      { cmd: 'open_link', args: { url: 'https://example.com/?a=1' } }, { cmd: 'open_link', args: { url: 'file:///C:/x' }, bad: true },
      { cmd: 'open_log_folder' }, { cmd: 'dismiss_unclean_exit' },
      { cmd: 'problem_report', args: { language: 'en', crash: false } }, { cmd: 'problem_report', args: { language: 'pt-BR', crash: true } },
      { cmd: 'answer_plan', args: { vendor: 'claude', plan: 'max' } }, { cmd: 'answer_plan', args: { vendor: 'codex', plan: 'nothing like it' }, either: true }, { cmd: 'quota' },
      { cmd: 'show_conversation', args: { id: '$missing' } }, { cmd: 'site_errors', args: { id: '$missing' } }, { cmd: 'site_extensions' },
      { cmd: 'hook_list' },
      { write: { 'home/.claude/settings.json': { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo before' }] }] } } } }, { cmd: 'hook_list' },
      { cmd: 'storage_choose', args: { reset: false }, bad: true }, { cmd: 'storage_choose', args: { reset: true }, either: true }, { cmd: 'storage_choice' }, { cmd: 'storage_move_request', either: true }, { cmd: 'storage_move_cancel' }, { cmd: 'storage_move_remove' }, { cmd: 'storage_move' },
      { restart: true, engine: 'other' }, { cmd: 'notes_seen' }, { cmd: 'quota' },
    ],
  },
  {
    name: 'ended-badly',
    seed: { files: { 'data/running.marker': '{"at":1767322800000,"version":"2.0.0","commit":"8cfa0a8f2765"}' } },
    steps: [
      { cmd: 'state' }, { cmd: 'problem_report', args: { language: 'en', crash: true } }, { cmd: 'dismiss_unclean_exit' }, { cmd: 'state' },
      { restart: true, engine: 'other' }, { cmd: 'state' },
    ],
  },
  {
    name: 'preferences-kept',
    steps: [
      { cmd: 'global_memory_list' },
      ...['language', 'taste', 'stack', 'lesson', 'nonsense'].map((category) => ({ cmd: 'global_memory_add', args: { category, text: `Prefer short ${category} answers.` }, either: true })),
      { cmd: 'global_memory_add', args: { category: 'language', text: '' }, bad: true }, { cmd: 'global_memory_list', save: { kept: 'items.1.id' } }, { cmd: 'global_memory_remove', args: { id: '$kept' } },
      { cmd: 'global_memory_remove', args: { id: 'nope' }, either: true }, { cmd: 'global_memory_promote', args: { id: 'nope' }, either: true }, { cmd: 'global_memory_dismiss', args: { id: 'nope' }, either: true },
      { restart: true, engine: 'other' }, { cmd: 'global_memory_list' },
    ],
  },
];
