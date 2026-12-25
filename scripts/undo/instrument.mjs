// Writes a copy of the undo test of slice.test.ts that says, when it fails, what was looked at, written and alive, and when.
import { readFileSync, writeFileSync } from 'node:fs';
const s = readFileSync('tests/node/engine/slice.test.ts', 'utf8').replaceAll('\r\n', '\n');
const once = (text, from, to) => { if (text.split(from).length !== 2) throw new Error(`not once: ${from}`); return text.replace(from, () => to); };
const start = s.indexOf("for (const vendor of ['claude', 'codex']) {\n  test(`what a turn changed");
if (start < 0) throw new Error('the test is not there');
let b = s.slice(start);
b = once(b, "    let engine = await started(world, t.after.bind(t), [vendor]);\n", `    let engine = await started(world, t.after.bind(t), [vendor]);
    const seen: object[] = [];
    const begun = Date.now();
    t.after(() => console.log('  TOOK', vendor, Date.now() - begun));
    const note = (what: string, more: object = {}): void => void seen.push({ at: Date.now(), what, ...more });
    const alive = (): number[] => calls(world).filter((c) => { try { process.kill(c.pid, 0); return true; } catch { return false; } }).map((c) => c.pid);
    const hear = (engine as any).hear.bind(engine);
    (engine as any).hear = (line: string) => { const m = JSON.parse(line).event; if (m?.type === 'message') note('said', { id: m.conversationId.slice(0, 4), role: m.message.role, status: m.message.status, n: m.message.text.length, look: m.message.rewind && [m.message.rewind.at, m.message.rewind.sealed, m.message.rewind.coverage] }); hear(line); };
    try {
`);
const waits = /      assert\.equal\(error, undefined\);\n(      await .*'the first words'\);\n|      await streaming\(engine, ok\);\n)/.exec(b);
b = once(b, waits[0], `      note('answered', { id: ok?.slice(0, 4), alive: alive() });\n${waits[0]}      note('words', { alive: alive() });\n`);
b = once(b, "    const says = async (projectId: string, conversationId?: string): Promise<string> => {\n", "    const says = async (projectId: string, conversationId?: string): Promise<string> => {\n      note('send', { projectId, alive: alive() });\n");
b = once(b, "      return folder;\n    };\n", "      note('wrote', { folder });\n      return folder;\n    };\n");
const end = b.lastIndexOf('  });\n}');
b = `${b.slice(0, end)}    } catch (error) {
      console.log('WRONG', vendor, String((error as Error).stack).split('\\n').filter((l) => /zz_undo/.test(l)).join(' '), JSON.stringify([(error as any).actual, (error as any).expected]));
      console.log('  WHY', String((error as Error).message).slice(0, 300));
      for (const one of seen.slice(-60)) console.log('  ', JSON.stringify(one));
      for (const c of calls(world)) if (c.sent.length) console.log('  CLI', c.pid, c.cwd, JSON.stringify(c.sent.map((l: any) => [l.at, l.in.method ?? l.in.type ?? 'answer', l.in.params?.cwd]).slice(-12)));
      console.log('  ERR', engine.stderr.slice(-1500));
      throw error;
    }
${b.slice(end)}`;
writeFileSync('tests/node/engine/zz_undo.test.ts', `${s.slice(0, s.indexOf('\ntest('))}\n${b}`);
