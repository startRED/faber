import { defineConfig } from 'vite';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import solid from 'vite-plugin-solid';
import { keptTransform } from './scripts/checks/kept-transform.mjs';
import { woff2OnlyPlugin } from './scripts/checks/woff2-only.mjs';

// The screen lives in ui/; Tauri loads the built files from dist/, or this dev server during `npm run dev`.
export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [keptTransform(solid(), {
    folder: resolve(import.meta.dirname, 'node_modules/.cache/solid'),
    tools: process.version + readFileSync(resolve(import.meta.dirname, 'package-lock.json'), 'utf8'),
  }), {
    name: 'test-build-output',
    apply: 'build',
    // The standard mark of a folder that can be made again: Faber then does not keep a finished copy for it.
    generateBundle() {
      if (this.environment.config.mode !== 'test') return;
      this.emitFile({ type: 'asset', fileName: 'CACHEDIR.TAG', source: 'Signature: 8a477f597d28d172789f06886806bc55\n' });
      // What `scripts/ui-suite.mjs` reads again to tell whether this build still stands.
      this.emitFile({ type: 'asset', fileName: 'modules.json', source: JSON.stringify([...this.getModuleIds()]) });
    },
    configResolved(config) {
      if (config.mode !== 'test') return;
      const test = resolve(config.root, '../dist-test');
      if (resolve(config.root, config.build.outDir) !== test) {
        throw new Error('The test build must write to dist-test/. Pass --outDir ../dist-test.');
      }
      const production = resolve(config.root, '../dist');
      if ([test, production].some((dir) => lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())) {
        throw new Error('The test build needs separate dist-test/ and dist/ folders, without linked output folders.');
      }
    },
  }, {
    // Each check file says its own name first, so `scripts/ui-suite.mjs --files` can run some of them.
    name: 'check-files',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      const name = /\/tests\/ui\/([\w-]+)\.check\.ts$/.exec(id.replaceAll('\\', '/'))?.[1];
      return name === undefined ? undefined : { code: `import { fromFile } from './check.ts';fromFile('${name}');${code}`, map: null };
    },
  }, {
    name: 'visual-runtime',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => ({
        html: html.replace(/(<script\b[^>]*\btype=)["']module["']/g, '$1"application/faber-module"')
          .replace(/<link\b[^>]*\brel=["']modulepreload["'][^>]*>/g, ''),
        tags: [{ tag: 'script', children: readFileSync(new URL('./ui/visual-runtime.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n'), injectTo: 'body' as const }],
      }),
    },
  }],
  // The webview reads woff2: the woff copies Fontsource lists as a fallback are left out of the build.
  css: { postcss: { plugins: [woff2OnlyPlugin()] } },
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  // The capture worklet (ui/capture-worklet.js) is loaded by address, and the page's CSP has no data: scripts: never inline it.
  // WebView2 is evergreen Chromium and macOS uses WKWebView (Safari 18+): below chrome123 the CSS minifier rewrites
  // light-dark() into variables only a CSS color-scheme sets, while omitting safari18 strips -webkit-user-select.
  build: {
    rolldownOptions: { output: { charset: 'ascii' } },
    outDir: '../dist', emptyOutDir: true, target: 'es2023', cssTarget: ['chrome123', 'safari18'],
    assetsInlineLimit: (file) => (file.endsWith('capture-worklet.js') ? false : undefined),
  },
});
