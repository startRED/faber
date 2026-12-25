// What reaches a server, played against one of the case's own: both engines download from FABER_SETUP_SOURCE.
import { createHash } from 'node:crypto';
import { OLD_DATA, PROJECT, SITE } from './seeds.mjs';

const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');
const either = { either: true };
const bad = { bad: true };
const SHA = 'a'.repeat(40);
const long = (n) => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(BigInt(n)); return bytes; };
const whole = (n) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(n); return bytes; };
const words = (text) => Buffer.concat([long(text.length), Buffer.from(text)]);
/** The head of a model file: its kind and a context short enough to be the same on any graphics card. */
const MODEL = Buffer.concat([Buffer.from('GGUF'), whole(3), long(0), long(2), words('general.architecture'), whole(8), words('tiny'), words('tiny.context_length'), whole(4), whole(32768)]);
const gguf = (name, bytes = MODEL, size = bytes.length) => ({ rfilename: name, size, lfs: { sha256: sum(bytes) } });
const at = (repo, file) => `/${repo}/resolve/${SHA}/${file}`;
/** A zip with codex-x86_64-pc-windows-msvc.exe, whose bytes are `abc` (engine/tests/install.rs has the same). */
const ZIP = Buffer.from('504b030414000000000000000000c2412435030000000300000020000000636f6465782d7838365f36342d70632d77696e646f77732d6d7376632e657865616263504b0102140014000000000000000000c24124350300000003000000200000000000000000000000000000000000636f6465782d7838365f36342d70632d77696e646f77732d6d7376632e657865504b050600000000010001004e000000410000000000', 'hex');
const hub = () => ({
  '/api/models': [{ id: 'maker/Tiny-1B-GGUF', gated: false, downloads: 5, likes: 2 }, { id: 'maker/Closed-GGUF', gated: 'auto', downloads: 9, likes: 9 }],
  '/api/models/maker/Tiny-1B-GGUF': { sha: SHA, gated: false, siblings: [gguf('Tiny-1B-Q4_K_M.gguf'), gguf('Tiny-1B-Q8_0.gguf', Buffer.from('GGUF other'), 140), { rfilename: 'README.md', size: 5 }] },
  '/api/models/maker/Closed-GGUF': { sha: SHA, gated: 'auto', siblings: [] },
  [at('maker/Tiny-1B-GGUF', 'Tiny-1B-Q4_K_M.gguf')]: MODEL,
  [at('maker/Tiny-1B-GGUF', 'Tiny-1B-Q8_0.gguf')]: 'not what was announced '.repeat(7).slice(0, 140),
});
/** An engine the person chose, so none is fetched before a model: which build that would be depends on the graphics card. */
const chosen = { files: { 'engine/llama-server.exe': 'not run', 'data/local-models.json': { engine: '$world\\engine\\llama-server.exe' } } };
/** The same with a program that answers, and a model of the person's own. */
const served = {
  files: { 'models/tiny.gguf': { $base64: MODEL.toString('base64') }, 'data/local-models.json': { engine: '$world\\fake\\engine\\llama-server.exe' } },
  programs: { 'fake/engine/llama-server.exe': 'tests/compare/programs/llama-server.mjs' },
};
const saved = (more) => ({ cmd: 'save_local_model', args: { model: (held) => ({ ...held.model, ...more }) } });
const tested = (more) => ({ cmd: 'test_local_model', args: { id: '$id' }, ...more });
const releases = (origin) => ({
  '/releases/latest': { tag_name: 'rust-v0.162.1', draft: false, prerelease: false, assets: [{ name: 'codex-x86_64-pc-windows-msvc.exe.zip', size: ZIP.length, browser_download_url: `${origin}/codex.zip`, digest: `sha256:${sum(ZIP)}` }] },
  '/codex.zip': ZIP,
});
const PIECES = '```faber-piece\n{"type":"checklist","title":"Before the oven","items":["Weigh the flour","Wait an hour"]}\n```\n\nThen:\n\n```faber-piece\n{"type":"tabs","title":"Breads","items":[{"label":"Rye","text":"Dark."},{"label":"Wheat","text":"Light."}]}\n```\n';
const piece = (block, value, more = {}) => ({ cmd: 'save_piece_value', args: { id: 'pieces', messageId: 'p2', block, value }, ...more });
const SKILL = '---\nname: stageshow\ndescription: An older copy.\n---\n\nSay it on a stage.\n';
const tool = (cmd, args = {}, more = {}) => ({ cmd, args: { id: 'stageshow', ...args }, ...more });

export default [
  {
    name: 'local-models', site: hub, seed: chosen,
    steps: [{ cmd: 'search_local_models', args: { words: 'tiny' } }, { cmd: 'local_model_versions', args: { repo: 'maker/Tiny-1B-GGUF' } }, { cmd: 'local_model_versions', args: { repo: 'maker/Closed-GGUF' }, ...bad }, { cmd: 'local_model_versions', args: { repo: 'maker/None-GGUF' }, ...bad },
      { cmd: 'download_local_model', args: { repo: 'maker/Tiny-1B-GGUF', version: 'none' }, ...bad }, { cmd: 'download_local_model', args: { repo: 'maker/Tiny-1B-GGUF', version: 'Q4_K_M' } },
      { cmd: 'local_models', until: (view) => view.models.length === 1 && !view.downloads.length }, { cmd: 'download_local_model', args: { repo: 'maker/Tiny-1B-GGUF', version: 'Q4_K_M' }, ...bad }, { restart: true, engine: 'other' }, { cmd: 'local_models' }],
  },
  {
    // With twice the context that fits, then as it was left; with one that never uses its tools, and one that answers nothing.
    name: 'local-model-tested', seed: served, slow: 1,
    steps: [{ cmd: 'add_local_model', args: { path: '$world\\models\\tiny.gguf' }, save: { model: 'model', id: 'model.id' } }, saved({ context: 131072 }), tested(), { cmd: 'local_models' }, tested(), { cmd: 'stop_local_model' },
      saved({ context: 32768, extra: '--seed 1' }), tested(), saved({ context: 32768, extra: '--seed 2' }), tested(bad), { cmd: 'local_models' }, { cmd: 'stop_local_model' }, tested({ args: { id: 'none' }, ...bad }), { restart: true, engine: 'other' }, { cmd: 'local_models' }],
  },
  {
    name: 'local-model-refused', site: hub, seed: chosen,
    steps: [{ cmd: 'download_local_model', args: { repo: 'maker/Tiny-1B-GGUF', version: 'Q8_0' } }, { cmd: 'local_models', until: (view) => view.downloads.length && view.downloads.every((one) => one.error), save: { one: (view) => view.downloads.at(-1).id } },
      { cmd: 'local_download', args: { id: '$one', action: 'cancel' } }, { cmd: 'local_models' }],
  },
  {
    name: 'local-engine', site: hub,
    steps: [{ cmd: 'install_local_engine' }, { cmd: 'local_models', until: (view) => view.downloads.length === 1, skip: 'the build for this PC', save: { one: 'downloads.0.id' } }, { cmd: 'local_download', args: { id: '$one', action: 'pause' } }, { cmd: 'local_download', args: { id: '$one', action: 'cancel' } }, { cmd: 'local_models', until: (view) => !view.downloads.length }],
  },
  {
    name: 'an-ai-program', site: releases,
    steps: [{ cmd: 'setup_install', args: { vendor: 'claude' }, ...bad }, { cmd: 'setup_install', args: { vendor: 'none' }, ...bad }, { cmd: 'setup_install', args: { vendor: 'codex' } }],
  },
  {
    name: 'a-tool-kept-from-before',
    seed: { files: { 'data/tools/installed.json': { stageshow: '0'.repeat(40) }, 'data/tools/plugin/skills/stageshow/SKILL.md': SKILL } },
    steps: [{ cmd: 'tools_list', skip: 'the whole catalog, compared elsewhere' }, { cmd: 'tools_inventory', args: { projectId: null } }, tool('tools_prepare_replacement', {}, { save: { plan: 'plan' } }), { cmd: 'tools_replace', args: (saved) => ({ plan: saved.plan }), ...bad },
      tool('tools_set_enabled', { enabled: false }, either), tool('tools_set_enabled', { enabled: true }, either), tool('tools_install', {}, bad), { cmd: 'tools_install', args: { id: 'none' }, ...bad },
      tool('tools_remove', {}, either), tool('tools_restore', {}, either), { restart: true, engine: 'other' }, { cmd: 'tools_inventory', args: { projectId: null } }, { cmd: 'tools_clear_removed' }],
  },
  {
    name: 'dictation-model',
    seed: { files: { 'data/dictation/note.txt': 'kept' } },
    steps: [{ cmd: 'dictation_model_install', args: { id: 'none' }, ...bad }, { cmd: 'dictation_model_install', args: { id: 'base' }, ...bad }, { cmd: 'dictation_model_remove', args: { id: 'base' }, ...either }, { cmd: 'dictation_status', args: { appLanguage: 'en' } }],
  },
  {
    name: 'pieces',
    seed: { files: { ...SITE, 'data/projects.json': [PROJECT], 'data/conversations/pieces.json': { ...OLD_DATA['data/conversations/work.json'], id: 'pieces', title: 'Pieces', messages: [{ id: 'p1', role: 'user', text: 'Bread?', at: 1700000000000 }, { id: 'p2', role: 'assistant', text: PIECES, at: 1700000001000, status: 'done', vendor: 'claude' }] } }, repos: ['site'] },
    steps: [piece(0, [true, false]), piece(1, 1), piece(1, 2, bad), piece(0, [true], bad), piece(2, 0, bad), { cmd: 'open', args: { id: 'pieces' } }, { cmd: 'visual_pieces', args: { id: 'pieces', messageId: 'p2' } }, piece(0, [true, true]), { restart: true, engine: 'other' }, { cmd: 'visual_pieces', args: { id: 'pieces', messageId: 'p2' } }],
  },
];
