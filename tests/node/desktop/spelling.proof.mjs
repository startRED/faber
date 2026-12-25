// A misspelt word in the message box, under a person's own keys and mouse: Windows' speller underlines it, the right-click menu
// offers the correction, and nothing is asked of the network, not even in a language this Windows cannot spell. Only real keys
// make Chromium look at a word, so it takes the keyboard and runs on a hosted machine with English Windows:
// `node tests/node/desktop/spelling.proof.mjs`. Needs the test screen (`vite build --mode test --outDir ../dist-test`).
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Ctx } from '../../screen/driver/app.ts';
import { claudeChat, startSettings } from '../../screen/driver/helpers.ts';
import { mouseOver } from '../../screen/driver/mouse.ts';
import { css } from '../../screen/driver/page.ts';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('only on a hosted machine: it takes the keyboard');

const FIELD = "document.querySelector('.composer textarea')";
/** The middle of `word` in the message box. */
const place = (word) => `(() => {
  const field = ${FIELD}, look = getComputedStyle(field), box = field.getBoundingClientRect();
  const pen = document.createElement('canvas').getContext('2d');
  pen.font = look.font;
  const from = field.value.indexOf(${JSON.stringify(word)});
  const x = pen.measureText(field.value.slice(0, from)).width + pen.measureText(${JSON.stringify(word)}).width / 2;
  return [box.x + parseFloat(look.paddingLeft) + x, box.y + parseFloat(look.paddingTop) + parseFloat(look.lineHeight) / 2];
})()`;
const MENU = "[...document.querySelectorAll('.cmenu:not(.leaving) [role=menuitem]')].map((b) => b.textContent)";

/** Opens Faber seen, with its data its own, and types `text` in the message box by the keyboard. */
async function typed(text, args = []) {
  const ctx = new Ctx({ kind: 'electron', main: 'src/desktop/main.ts' }, '.faber/verify/screen/shots');
  const own = ctx.sandbox.env.bind(ctx.sandbox);
  ctx.sandbox.env = (...given) => {
    const { FABER_HIDDEN: _, ...env } = own(...given);
    return env;
  };
  startSettings(ctx, 'en');
  const app = await ctx.launch({ ...claudeChat(), args });
  const { page } = app;
  const mouse = await mouseOver(app.pid);
  const field = await page.labelled('composer.message');
  await page.waitVisible(field);
  await mouse.do('left', ...(await page.eval(`(() => { const r = ${FIELD}.getBoundingClientRect(); return [r.x + 40, r.y + r.height / 2]; })()`)));
  await mouse.do('type', text);
  await page.waitFor('the words typed', `${FIELD}.value === ${JSON.stringify(text)}`);
  await wait(2500);
  return { ctx, app, page, mouse };
}

/** How many points of the underline's red the message box has, as drawn. The edges of letters are never that red. */
async function red({ ctx, app, page }, name) {
  await ctx.shot(app, name);
  const picture = readFileSync(path.join(ctx.shots, `${name}.png`)).toString('base64');
  return page.eval(`(async () => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob('${picture}'), (c) => c.charCodeAt(0))]));
    const box = ${FIELD}.getBoundingClientRect(), scale = image.width / innerWidth;
    const pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(box.x * scale, box.y * scale, box.width * scale, box.height * scale);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 150 && data[i + 1] < 10 && data[i + 2] < 10) n++;
    return n;
  })()`);
}

async function done({ ctx, mouse }) {
  mouse.close();
  for (const problem of await ctx.finish()) console.log(problem);
}

const text = 'this sentense is wrogn today ';
const seen = await typed(text);
const { page, mouse, ctx, app } = seen;
try {
  const marked = await red(seen, 'spelling');
  console.log('red points', marked, 'memory', await ctx.memoryParts(app));
  assert.ok(marked > 60, 'the misspelt words are underlined');
  const edit = await Promise.all(['menu.cut', 'menu.copy', 'menu.paste', 'menu.selectAll'].map((key) => page.textOf(key)));

  await mouse.do('right', ...(await page.eval(place('sentense'))));
  await page.waitVisible(css('.cmenu'));
  assert.deepEqual(await page.eval(MENU), ['sentence', ...edit], 'the correction comes first');
  await wait(400);
  await ctx.shot(app, 'spelling-menu');
  await page.click(css('.cmenu [role=menuitem]').hasText('sentence'));
  await page.waitFor('the word corrected', `${FIELD}.value === 'this sentence is wrogn today '`);
  await page.waitGone(css('.cmenu'));
  console.log('underlined, and corrected from the menu: ok');

  // By the keyboard alone, at the caret.
  await page.eval(`(() => { const field = ${FIELD}, at = field.value.indexOf('wrogn') + 2; field.focus(); field.setSelectionRange(at, at); })()`);
  await mouse.do('menu');
  await page.waitVisible(css('.cmenu'));
  const offered = await page.eval(MENU);
  assert.ok(offered.length > 4 && offered.length <= 8 && offered.includes('wrong'), `the Menu key offers it too: ${offered}`);
  await page.eval("[...document.querySelectorAll('.cmenu [role=menuitem]')].find((b) => b.textContent === 'wrong').click()");
  await page.waitFor('the word corrected', `${FIELD}.value === 'this sentence is wrong today '`);
  await page.waitGone(css('.cmenu'));
  await wait(1000);
  assert.ok(await red(seen, 'spelling-after') < 5, 'no underline is left');

  await mouse.do('right', ...(await page.eval(place('today'))));
  await page.waitVisible(css('.cmenu'));
  assert.deepEqual(await page.eval(MENU), edit, 'a word well spelt has the plain menu');
  await page.press('Escape');
  console.log('the Menu key, and a word with nothing to correct: ok');
} catch (error) {
  await ctx.failureShot('spelling-failed');
  console.log(await page.eval(`JSON.stringify([${FIELD}.value, ${MENU}, document.hasFocus()])`).catch(String));
  throw error;
} finally {
  await done(seen);
}

// In a language this Windows has no speller for, Chromium wants a dictionary of its maker's.
const net = path.resolve('.faber/verify/screen/net.json');
const foreign = await typed('esta frase tem um errro aqui ', ['--lang=fr', `--log-net-log=${net}`]);
const kept = globSync('**/*.bdic', { cwd: foreign.ctx.sandbox.dir });
await done(foreign);
assert.ok(existsSync(net), 'the browser wrote what it asked of the network');
const asked = [...new Set([...readFileSync(net, 'utf8').matchAll(/"(?:https?|wss?):\/\/[^"]+/g)].map(([url]) => url.slice(1)))];
const away = asked.filter((url) => !/^(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost)(?:[:/ ]|$)/.test(url));
console.log('asked of the network', asked);
assert.deepEqual([kept, away], [[], []], 'no dictionary came from anywhere, and nothing was asked for');
console.log('a language Windows cannot spell asks nobody: ok');
process.exit(0);
