/** The pages of Settings, in the order its list shows them: each one's id, the key of its name and its icon. Settings draws
 * them and the command box finds them, so there is one table and the box does not load the page to read it. */
export const GROUPS = [
  ['set.nav.preferences', [
    ['general', 'set.general', 'gear'],
    ['appearance', 'set.appearance', 'palette'],
    ['accounts', 'set.subscriptions', 'spark'],
    ['local', 'set.nav.local', 'database'],
    ['instructions', 'set.nav.instructions', 'sheet'],
    ['access', 'set.nav.access', 'shield'],
    ['automatic', 'set.nav.automatic', 'wand'],
  ]],
  ['set.nav.tools', [
    ['browser', 'set.nav.browser', 'globe'],
    ['terminal', 'set.nav.terminal', 'terminal'],
    ['projects', 'set.projects', 'branch'],
    ['voice', 'set.voice', 'mic'],
  ]],
  ['set.nav.app', [
    ['notifications', 'set.nav.notifications', 'bell'],
    ['privacy', 'set.privacy', 'lock'],
    ['about', 'set.nav.about', 'box'],
  ]],
] as const;
export const SECTIONS = [...GROUPS[0][1], ...GROUPS[1][1], ...GROUPS[2][1]];

export type Section = (typeof SECTIONS)[number][0];
