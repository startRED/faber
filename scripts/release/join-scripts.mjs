// Joins the scripts of the packed app into a few files. The engine alone is more than 700 modules, and each start found, read
// and compiled them one by one inside the archive before the engine's first line ran: most of the time a person waited for the
// message box. Every entry keeps its place and its name, so what starts it by path still finds it; what two entries share goes
// into files beside them.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { rolldown } from 'rolldown';

const slashes = (file) => file.replaceAll('\\', '/');
/** Where the shared files go: as deep in the app as most entries. */
const SHARED = 'src/joined';

/** What a module said of its own place, said again from the joined file `at`. `import.meta.filename` stays that file's own. */
export function replaced(text, at) {
  const from = (place) => { const rest = path.posix.relative(path.posix.dirname(at), place) || '.'; return JSON.stringify(rest.startsWith('.') ? rest : `./${rest}`); };
  return text
    .replace(/__FABER_FOLDER__\("([^"]+)"\)/g, (_, module) => `(process.getBuiltinModule("node:path").join(import.meta.dirname, ${from(path.posix.dirname(module))}))`)
    .replace(/__FABER_ADDRESS__\("([^"]+)"\)/g, (_, module) => `(new URL(${from(module)}, import.meta.url).href)`);
}

/**
 * Joins what `entries` import, in the folder `folder` of plain scripts, and takes away the modules that are in the joined files
 * now, but for those in `keep`. Answers the scripts that were written and the modules inside them.
 */
export async function joinScripts(folder, entries, keep = []) {
  // An entry is looked for from `cwd`: a folder named from here would be looked for inside itself.
  const staged = path.resolve(folder);
  const at = (id) => slashes(path.relative(staged, id));
  const bundle = await rolldown({
    input: Object.fromEntries(entries.map((entry) => [entry.replace(/\.js$/, ''), path.join(staged, entry)])),
    cwd: staged,
    platform: 'node',
    external: (id) => id === 'electron' || id.startsWith('node:'),
    onLog(level, log) {
      if (level === 'warn' && log.code !== 'CIRCULAR_DEPENDENCY') throw new Error(`The scripts do not join: ${log.message}`);
    },
    plugins: [{
      name: 'places',
      transform(code, id) {
        if (!code.includes('import.meta.')) return null;
        const own = JSON.stringify(at(id));
        return { code: code.replace(/\bimport\.meta\.dirname\b/g, `__FABER_FOLDER__(${own})`).replace(/\bimport\.meta\.url\b/g, `__FABER_ADDRESS__(${own})`) };
      },
    }],
  });
  const { output } = await bundle.generate({
    format: 'esm', entryFileNames: '[name].js', chunkFileNames: `${SHARED}/[name].js`, minify: false, keepNames: true,
    charset: 'ascii', comments: { legal: true, annotation: false, jsdoc: false },
  });
  await bundle.close();
  const inside = new Set(output.flatMap((one) => (one.type === 'chunk' ? one.moduleIds.filter((id) => path.isAbsolute(id)).map(at) : [])));
  const kept = new Set([...keep, ...entries]);
  for (const file of inside) if (!kept.has(file)) rmSync(path.join(staged, file), { force: true });
  for (const one of output) {
    const file = path.join(staged, one.fileName);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, replaced(one.code, one.fileName));
  }
  return { files: output.map((one) => one.fileName), modules: [...inside] };
}
