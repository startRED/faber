// Throwaway: writes scripts/measure/pane-memory.mjs, the performance lane's script with other steps: the memory at rest, with a
// chat open, with a page in the browser pane, and after the pane is closed.
import { readFileSync, writeFileSync } from 'node:fs';
let text = readFileSync('scripts/measure/feel.mjs', 'utf8');
const change = (from, to) => { if (!text.includes(from)) throw new Error(`not in feel.mjs: ${from}`); text = text.replace(from, () => to); };
change("import os from 'node:os';", "import os from 'node:os';\nimport { createServer } from 'node:http';");
change('const starts = quick ? 2 : 4;', 'const starts = 1;');
// The engine's loop is not watched: only the memory counts here.
change("const loops = which === 'after' ? {", "const loops = false ? {");
change("  await during('at rest', () => sleep(quick ? 2000 : 10_000));", `
  const read = async (name) => { await settle(30_000); const now = await memory(app); add(name + ' (MB)', now.total); parts.push({ which, at: name, ...now }); await shot(name.replace(/\\W+/g, '-')); };
  const wait = async (what, held) => { for (let i = 0; i < 300; i += 1) { if (await held()) return; await sleep(100); } throw new Error('never came: ' + what); };
  const seen = [];
  const rows = Array.from({ length: 4000 }, (_, i) => '<tr><td>' + i + '<td>a line of the table ' + i * 7 + '<td><button>do</button>').join('');
  const site = createServer((request, response) => {
    seen.push(request.url);
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(request.url === '/heavy'
      ? '<!doctype html><title>Heavy page</title><h1>Heavy page</h1><div id=p></div><table>' + rows + '</table><script>window.kept=Array.from({length:300000},(_,i)=>({i,name:"item "+i}));for(let n=0;n<12;n++){const c=document.createElement("canvas");c.width=1600;c.height=1000;c.style.width="300px";const g=c.getContext("2d");g.fillStyle="hsl("+n*30+" 60% 50%)";g.fillRect(0,0,1600,1000);p.append(c)}fetch("/heavy-ready")</script>'
      : '<!doctype html><title>Light page</title><h1>Light page</h1><script>fetch("/light-ready")</script>');
  });
  await new Promise((done) => site.listen(0, '127.0.0.1', done));
  try {
    const at = 'http://127.0.0.1:' + site.address().port;
    const visit = async (name) => {
      await click("document.querySelector('.site-address')");
      await page.run("(() => { const box = document.querySelector('.site-address'); box.focus(); box.select(); return true; })()");
      await page.call('Input.insertText', { text: at + '/' + name });
      await key('Enter', 13, { text: '\\r' });
      await wait(name, () => seen.includes('/' + name + '-ready'));
    };
    await click("document.querySelector('.area[data-tour=projects]')", "document.querySelector('.area[data-tour=projects]').getAttribute('aria-pressed') === 'true'");
    await click(ROW(WORK[0].title), SHOWS(WORK[0].marker));
    await read('a project chat open, no page');
    await click("document.querySelector('.pane-site')", "document.querySelector('.site-address')");
    await visit('light');
    await read('with a small page in the pane');
    await visit('heavy');
    await read('with a heavy page in the pane');
    await click("document.querySelector('.site-head .pane-close') ?? document.querySelector('.pane-close')", "!document.querySelector('.site-address')");
    await read('after the pane was closed');
  } finally { site.close(); site.closeAllConnections(); }
  running = null;
  await stop(app);
  return;`);
change("add('memory at rest (MB)', (await memory(app)).total);", "add('at rest, no conversation (MB)', (await memory(app)).total);");
change("if (which === 'before' || !trace) parts.push", 'parts.push');
writeFileSync('scripts/measure/pane-memory.mjs', text);
