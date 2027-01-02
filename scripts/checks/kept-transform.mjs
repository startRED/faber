// Keeps what a slow per-file transform of Vite answered, by the text of the file, for the next build (vite.config.ts). The Solid
// compiler took 3.7 s of a build of 6 s, for some 200 files of which a change touches a few. Only the answers the last build of a mode used are kept,
// in one file, and any reason not to trust them (another version of a tool, a damaged file) makes them again.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const digest = (...parts) => parts.reduce((hash, part) => hash.update(`${part.length}\0${part}`), createHash('sha256')).digest('hex');

/** `plugin`, whose `transform` depends on the file's text, its path and what `tools` names, and on nothing else. */
export function keptTransform(plugin, { folder, tools }) {
  const { transform, configResolved, closeBundle } = plugin;
  let file;
  let root;
  let before = new Map();
  const now = new Map();
  return {
    ...plugin,
    configResolved(config) {
      if (config.command === 'build') {
        root = config.root;
        file = join(folder, `${config.mode.replace(/\W/g, '-')}.json`);
        try { before = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')))); } catch { /* None kept, or a damaged file. */ }
      }
      return configResolved?.call(this, config);
    },
    async transform(code, id, options) {
      if (!file) return transform.call(this, code, id, options);
      const key = digest(tools, relative(root, id), JSON.stringify(options ?? null), code);
      const answer = before.get(key) ?? now.get(key) ?? (await transform.call(this, code, id, options));
      // What it answers nothing for is as quick to ask again.
      if (answer) now.set(key, { code: answer.code, map: answer.map ?? null });
      return answer;
    },
    closeBundle(...args) {
      // A build that failed has not seen every file.
      if (file && !args[0] && [...now.keys()].some((key) => !before.has(key))) {
        try {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(`${file}.${process.pid}`, JSON.stringify(Object.fromEntries(now)));
          renameSync(`${file}.${process.pid}`, file);
        } catch { /* The next build makes them again. */ }
      }
      return closeBundle?.apply(this, args);
    },
  };
}
