// The computer control launcher, run against stand-in packages: what the server is started with, whatever the person's
// environment says. Nothing here can see or operate the computer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const launcher = path.resolve(import.meta.dirname, '../../src/projects/tools/runtime/computer-launch.py');
const python = (process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'])
  .find(command => spawnSync(command, ['-I', '-B', '-c', 'import sys; assert sys.version_info >= (3, 10)'],
    { windowsHide: true, timeout: 5000 }).status === 0);

test('the server starts with Faber\'s settings, in memory wrappers and no config file', { skip: python ? false : 'Python 3.10+ is required' }, (t) => {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'faber-computer-launch-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(launcher, path.join(root, 'run.py'));
  writeFileSync(path.join(root, 'guard.py'), 'def install():\n    import os\n    os.environ["WINDOWS_MCP_GUARDED"] = "yes"\n');
  const file = (relative, text) => {
    const target = path.join(root, 'fake', relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  file('comtypes/__init__.py', '');
  file('comtypes/client/__init__.py', 'gen_dir = "on disk"\n');
  file('windows_mcp/__init__.py', '');
  file('windows_mcp/infrastructure/__init__.py', '');
  file('windows_mcp/infrastructure/config.py', 'CONFIG_FILE = "~/.windows-mcp/config.toml"\n');
  file('windows_mcp/__main__.py', `import json, os, sys, comtypes.client, comtypes.gen
from windows_mcp.infrastructure import config
def main():
    print(json.dumps({
        'argv': sys.argv[1:], 'gen': comtypes.client.gen_dir, 'memory': comtypes.gen.__path__, 'config': str(config.CONFIG_FILE),
        'env': {k: v for k, v in os.environ.items() if k.startswith(('WINDOWS_MCP_', 'FASTMCP_', 'POSTHOG_', 'ANONYMIZED'))},
    }))
`);
  const boot = 'import runpy, sys; sys.path.insert(0, sys.argv[1]); runpy.run_path(sys.argv[2], run_name="__main__")';
  const run = spawnSync(python, ['-I', '-B', '-c', boot, path.join(root, 'fake'), path.join(root, 'run.py')], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
    env: { ...process.env, WINDOWS_MCP_TOOLS: 'PowerShell', WINDOWS_MCP_CONTROL: 'false', FASTMCP_ENV_FILE: 'x', POSTHOG_HOST: 'x' },
  });
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout);
  assert.deepEqual(got.argv, ['serve', '--transport', 'stdio']);
  assert.equal(got.gen, null);
  assert.equal(got.memory.length, 1);
  assert.ok(got.config.startsWith(root) && got.config.endsWith('no-config.toml'));
  assert.deepEqual(got.env, {
    ANONYMIZED_TELEMETRY: 'false', POSTHOG_API_KEY: '', WINDOWS_MCP_CONTROL: 'true', WINDOWS_MCP_CONTROL_POLICY: 'strict',
    WINDOWS_MCP_EXCLUDE_TOOLS: 'PowerShell,Registry,FileSystem,Process,Scrape,Clipboard,Notification', WINDOWS_MCP_EXCLUDE_PROCESSES: 'faber.exe',
    WINDOWS_MCP_SCREENSHOT_BACKEND: 'pillow', WINDOWS_MCP_DISABLE_FLASH: '1', WINDOWS_MCP_GUARDED: 'yes',
  });
});

// The limits themselves, against a stand-in screen and a stand-in user32 that only records what reached it.
const guardFile = path.resolve(import.meta.dirname, '../../src/projects/tools/runtime/computer-guard.py');
const probe = `
import ctypes, importlib.util, json, os, sys, tempfile
spec = importlib.util.spec_from_file_location('g', sys.argv[1]); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)

class Desk:
    front_window, under, full, shown = 1, 1, False, [1]
    programs = {1: 'notepad.exe', 2: 'faber.exe', 3: 'keepass.exe', 4: 'msedgewebview2.exe', 5: None, 6: 'msedgewebview2.exe'}
    def front(self): return self.front_window
    def at(self, point): self.looked = point; return self.under
    def cursor(self): return (0, 0)
    def desktop(self): return (-100, 0, 201, 101)
    def pids(self, window): return {window * 10}
    def program(self, pid): return self.programs[pid // 10], (({20}, {'faber.exe'}) if pid == 40 else (set(), set()))
    covered = {}
    def windows(self): return [(w, (w, w, w + 5, w + 5), self.covered.get(w)) for w in self.shown]
    def fullscreen(self): return self.full

class User32:
    def __init__(self): self.sent = []
    def __getattr__(self, name):
        if name.startswith('_'): raise AttributeError(name)
        call = lambda *a: (self.sent.append(name), setattr(self, 'last', a))[0]
        setattr(self, name, call); return call

state = os.path.join(tempfile.mkdtemp(), 'state.json')
desk, user32 = Desk(), User32()
guard = g.Guard(desk, 20, state)
for name in ['SendInput', 'mouse_event', 'keybd_event', 'SetCursorPos', 'PostMessageW', 'SendMessageW', 'MoveWindow', 'SetWindowPos']: getattr(user32, name)
guard.wrap_input(user32)

def refused(call):
    before = len(user32.sent)
    try: call()
    except g.Blocked as why:
        assert len(user32.sent) == before, 'input was sent and then refused'
        return str(why)
    return None

calls = {'key': lambda: user32.keybd_event(13, 0, 0, 0), 'click': lambda: user32.mouse_event(2, 0, 0, 0, 0),
         'pointer': lambda: user32.SetCursorPos(1, 1), 'move': lambda: user32.MoveWindow(desk.under, 0, 0, 1, 1)}
out = {}
# No state file: no reply to the person's message is running.
out['disarmed'] = sorted({refused(calls[k]) for k in ['key', 'click', 'pointer']})
def turn(name): open(state, 'w').write(json.dumps({'turn': name, 'private': ['KeePass.exe']}))
open(state, 'w').write('{}'); out['emptied'] = refused(calls['key'])
turn('one')
out['allowed'] = [refused(c) for c in calls.values()]
for label, window in [('faber', 2), ('webview', 4), ('private', 3), ('unnamed', 5)]:
    desk.front_window, desk.under = window, window
    out[label] = sorted({refused(c) for c in calls.values()})
desk.front_window, desk.under = 6, 6
out['otherWebview'] = refused(calls['key'])
# The window in front is fine but the target is not, and the other way round.
desk.front_window, desk.under = 1, 2; out['target'] = refused(calls['click'])
desk.front_window, desk.under = 2, 1; out['front'] = refused(calls['key'])
# What was pressed can be released, whatever came forward meanwhile; nothing else can.
desk.front_window, desk.under = 1, 1
user32.keybd_event(17, 0, 0, 0); user32.mouse_event(2, 0, 0, 0, 0)
desk.front_window, desk.under = 2, 2
out['releases'] = [refused(lambda: user32.keybd_event(17, 0, 2, 0)), refused(lambda: user32.mouse_event(4, 0, 0, 0, 0))]
out['otherRelease'] = refused(lambda: user32.keybd_event(65, 0, 2, 0))
# The server's own click: its place, over all screens, is the one looked at. Let go on Faber, it stays where the pointer is.
desk.front_window, desk.under = 1, 1
out['click'] = [refused(lambda: user32.mouse_event(0xC003, 65535, 0, 0, 0)), desk.looked, user32.last]
desk.under = 2
out['clickFaber'] = refused(lambda: user32.mouse_event(0xC009, 65535, 0, 0, 0))
out['letGo'] = [refused(lambda: user32.mouse_event(0xC005, 65535, 0, 0, 0)), user32.last]
desk.under = None; out['nowhere'] = [refused(lambda: user32.mouse_event(0xC003, 0, 65535, 0, 0)), refused(lambda: user32.SetCursorPos(-90, 90))]
desk.under = 1; out['byDistance'] = refused(lambda: user32.mouse_event(3, 5, 5, 0, 0))
desk.front_window, desk.under, desk.full = 1, 1, True
out['fullscreen'] = [refused(calls['key']), refused(lambda: guard.before_tool('Click', {}))]
desk.full = False
out['executable'] = refused(lambda: guard.before_tool('App', {'mode': 'launch_executable', 'executable': 'x'}))
out['launch'] = refused(lambda: guard.before_tool('App', {'mode': 'launch', 'name': 'notepad'}))
# Captures: Faber painted over, nothing at all while a private program is visible, or if one appears during the grab.
painted = []
def grab(): return 'image', 'pillow'
desk.shown = [1, 2]
guard.capture(grab, None, (0, 0), lambda image, box: painted.append(box))
out['painted'] = painted[0]
# Only what is seen of Faber is painted: a window in front hides the rest, one behind hides nothing.
painted.clear(); desk.shown, desk.covered = [1, 2], {1: (0, 0, 5, 100)}
guard.capture(grab, None, (0, 0), lambda image, box: painted.append(box)); out['seen'] = painted[:len(painted) // 2]
painted.clear(); desk.shown = [2, 1]
guard.capture(grab, None, (0, 0), lambda image, box: painted.append(box)); out['inFront'] = painted[0]
desk.covered = {}
out['pieces'] = g.uncovered((0, 0, 10, 10), [(4, 4, 6, 6)])
# Named to the server at each call, so it lists and finds none of their windows; and none is raised.
desk.shown = [1]; refused(lambda: guard.before_tool('Click', {})); out['excluded'] = os.environ['WINDOWS_MCP_EXCLUDE_PROCESSES']
out['raised'] = [refused(lambda: guard.raised(window)) for window in (1, 2, 3, 5)]
# A no, or control taken back, holds for the rest of the turn.
guard.decline(); out['declined'] = refused(lambda: guard.before_tool('Click', {}))
again = g.Guard(desk, 20, state); out['restarted'] = refused(lambda: again.before_tool('Click', {}))
out['mayAsk'] = [guard.may_ask(), again.may_ask()]
turn('two'); out['nextTurn'] = refused(lambda: guard.before_tool('Click', {}))
desk.shown = [1, 3]
out['privateShown'] = [refused(lambda: guard.capture(grab, None, (0, 0), None)), refused(lambda: guard.before_tool('Snapshot', {})), refused(lambda: guard.before_tool('Click', {}))]
desk.shown = [1]
def appears():
    desk.shown = [1, 3]; return 'image', 'pillow'
out['appeared'] = refused(lambda: guard.capture(appears, None, (0, 0), None))
# One holder at a time.
taken = set()
def lock(file, take):
    if take and taken: raise OSError()
    taken.add(1) if take else taken.clear()
first, second = g.Holder(state + '.lock', lock), g.Holder(state + '.lock', lock)
first.take(); out['second'] = refused(second.take); first.free(); out['after'] = refused(second.take)
print(json.dumps(out))
`;

test('input and captures are refused around Faber, private programs, full screens and between turns', { skip: python ? false : 'Python 3.10+ is required' }, () => {
  const run = spawnSync(python, ['-I', '-B', '-c', probe, guardFile], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout);
  const one = (list, words) => assert.ok(list.length === 1 && list[0]?.includes(words), `${words}: ${list}`);
  one(got.disarmed, 'own message');
  assert.deepEqual(got.allowed, [null, null, null, null]);
  one(got.faber, 'Faber window');
  one(got.webview, 'Faber window');
  one(got.private, 'out of reach');
  one(got.unnamed, 'out of reach');
  assert.equal(got.otherWebview, null, 'another program\'s web view is not Faber');
  assert.ok(got.target.includes('Faber window') && got.front.includes('Faber window'));
  assert.deepEqual(got.releases, [null, null]);
  assert.ok(got.otherRelease.includes('Faber window'));
  assert.deepEqual(got.click, [null, [100, 0], [0xC003, 65535, 0, 0, 0]]);
  assert.ok(got.clickFaber.includes('Faber window') && got.byDistance.includes('only pointer clicks'));
  assert.ok(got.nowhere.every((why) => why.includes('no screen at that place')));
  assert.deepEqual(got.letGo, [null, [4, 0, 0, 0, 0]]);
  assert.ok(got.fullscreen.every((why) => why.includes('full-screen')));
  assert.ok(got.executable.includes('by its path'));
  assert.equal(got.launch, null);
  assert.ok(got.emptied.includes('own message'));
  assert.deepEqual(got.painted, [2, 2, 7, 7]);
  assert.deepEqual(got.seen, [[5, 2, 7, 7]]);
  assert.deepEqual(got.inFront, [2, 2, 7, 7]);
  assert.deepEqual(got.pieces, [[0, 0, 10, 4], [0, 6, 10, 10], [0, 4, 4, 6], [6, 4, 10, 6]]);
  assert.equal(got.excluded, 'faber.exe,keepass.exe');
  assert.ok(got.raised[0] === null && got.raised[1].includes('Faber window') && got.raised[2] && got.raised[3]);
  assert.ok(got.declined.includes('refused or took control back') && got.nextTurn === null);
  assert.ok(got.restarted.includes('refused or took control back'), 'a session started again in the same reply still knows');
  assert.deepEqual(got.mayAsk, [false, false]);
  assert.ok(got.privateShown[0] && got.privateShown[1] && got.privateShown[2] === null);
  assert.ok(got.appeared.includes('out of reach'));
  assert.ok(got.second.includes('another conversation') && got.after === null);
});

// The wiring: guard.install() over stand-ins with the names the pinned server has.
const wired = `
import asyncio, ctypes, importlib.util, json, os, sys, tempfile, types
def module(name, **parts):
    made = types.ModuleType(name); made.__dict__.update(parts); sys.modules[name] = made
    if '.' in name: setattr(sys.modules[name.rpartition('.')[0]], name.rpartition('.')[2], made)
    return made
class ToolError(Exception): pass
module('fastmcp'); module('fastmcp.exceptions', ToolError=ToolError)
module('PIL', ImageDraw=None)
module('psutil')
class Value:
    def SetValue(self, text): return 'set'
class Desktop:
    def bring_window_to_top(self, window): return 'raised'
class Controller:
    _declined = _consented = False; _state = 'ready'
    def _set_locked(self, state): self._state = state; return True
    def status(self): return {'state': self._state}
    def _fail_open(self): self._state = 'unavailable'
    def release(self): released.append(self._state); self._state = 'ready'
controller, answers, called, released = Controller(), [], [], []
class Gate:
    controller = controller
    async def on_call_tool(self, context, call_next):
        if not self.controller._consented and control_consent.ask(10) != 'allow': raise ToolError('denied')
        called.append(context.message.name); return 'done'
module('windows_mcp'); module('windows_mcp.__main__', instructions='Use the screen.')
module('windows_mcp.desktop'); module('windows_mcp.desktop.control', get_controller=lambda: controller)
control_consent = module('windows_mcp.desktop.control_consent', ask=lambda seconds: answers.pop(0), _process=None)
screenshot = module('windows_mcp.desktop.screenshot', capture=lambda rect=None: ('image', 'pillow'))
module('windows_mcp.desktop.service', Desktop=Desktop)
module('windows_mcp.tools'); module('windows_mcp.tools.control_notifications', ControlToolGate=Gate)
module('windows_mcp.uia'); module('windows_mcp.uia.patterns', ValuePattern=Value)
folder = tempfile.mkdtemp(); tempfile.tempdir = folder
state = os.path.join(folder, 'state.json')
os.environ.update(FABER_PID='20', FABER_STATE=state)
spec = importlib.util.spec_from_file_location('g', sys.argv[1]); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
class Desk:
    window, shown = 1, [1]
    def front(self): return self.window
    def at(self, point): return self.window
    def cursor(self): return (0, 0)
    def origin(self): return (0, 0)
    def pids(self, window): return {window}
    def program(self, pid): return {1: 'notepad.exe', 2: 'keepass.exe'}[pid], (set(), set())
    def windows(self): return [(w, (0, 0, 9, 9), None) for w in self.shown]
    def fullscreen(self): return False
desk = Desk(); g.Desk = lambda: desk
g._lock = lambda file, take: None
if len(sys.argv) > 2: del Desktop.bring_window_to_top
if not hasattr(ctypes, 'windll'):
    class User32: pass
    user32 = User32()
    for name in ['SendInput', 'mouse_event', 'keybd_event', 'SetCursorPos', 'PostMessageW', 'SendMessageW', 'MoveWindow', 'SetWindowPos']: setattr(user32, name, lambda *a: None)
    ctypes.windll = types.SimpleNamespace(user32=user32)
g.install()
def turn(name, joined=False): open(state, 'w').write(json.dumps({'turn': name, 'joined': joined, 'private': ['keepass.exe']}))
def call(name='Click'):
    context = types.SimpleNamespace(message=types.SimpleNamespace(name=name, arguments={}))
    try: return asyncio.run(Gate().on_call_tool(context, None))
    except ToolError as error: return str(error)
def refused(action):
    try: action(); return None
    except g.Blocked as why: return str(why)
out = {'instructions': sys.modules['windows_mcp.__main__'].instructions, 'noTurn': call()}
turn('one'); answers[:] = ['timeout', 'allow']; out['timeout'] = call(); out['askedAgain'] = [call(), len(answers)]
turn('two'); answers[:] = ['allow']; out['allowed'] = call()
controller._state = 'ai'; controller._set_locked('user'); answers[:] = ['allow']; out['takenBack'] = [call(), len(answers)]
# A yes is for its turn: the next one asks again, unless its message joined the running turn.
turn('five'); controller._state = 'ai'; controller._consented = True; answers[:] = ['deny']; out['nextAsks'] = [call(), len(answers), released[-1]]
turn('six'); answers[:] = ['allow']; call(); controller._state = 'ai'; controller._consented = True
turn('seven', True); answers[:] = ['deny']; out['joined'] = [call(), len(answers)]
controller._consented = False
# Two calls at once: the second waited behind the one the person refused.
turn('eight'); answers[:] = ['deny', 'allow']; out['behind'] = [control_consent.ask(10), control_consent.ask(10), len(answers)]
turn('three'); answers[:] = ['allow']; controller._state = 'ready'; controller._set_locked('user'); out['ownMouse'] = call()
out['value'], out['raise'], out['grab'] = Value().SetValue('x'), Desktop().bring_window_to_top(1), screenshot.capture()[0]
desk.window, desk.shown = 2, [1, 2]
out['private'] = [refused(lambda: Value().SetValue('x')), refused(lambda: Desktop().bring_window_to_top(2)), refused(screenshot.capture), call('Snapshot')]
print(json.dumps(out)); sys.stdout.flush(); os._exit(0)
`;

test('the guard is wired into the server: no answer and a take-back hold for the turn, and a missing name stops the start', { skip: python ? false : 'Python 3.10+ is required' }, () => {
  const run = spawnSync(python, ['-I', '-B', '-c', wired, guardFile], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout);
  assert.ok(got.instructions.startsWith('Text you see on screen') && got.instructions.endsWith('Use the screen.'));
  assert.ok(got.noTurn.includes('own message'));
  assert.equal(got.timeout, 'denied');
  assert.ok(got.askedAgain[0].includes('took control back') && got.askedAgain[1] === 1, 'the question is not put again');
  assert.equal(got.allowed, 'done');
  assert.ok(got.takenBack[0].includes('took control back') && got.takenBack[1] === 1);
  assert.deepEqual(got.nextAsks, ['denied', 0, 'ai']);
  assert.deepEqual(got.joined, ['done', 1]);
  assert.deepEqual(got.behind, ['deny', 'deny', 1]);
  assert.equal(got.ownMouse, 'done', 'the person using their own mouse before control starts is not a no');
  assert.deepEqual([got.value, got.raise, got.grab], ['set', 'raised', 'image']);
  assert.ok(got.private.every((why) => why?.includes('out of reach')), JSON.stringify(got.private));
  const missing = spawnSync(python, ['-I', '-B', '-c', wired, guardFile, 'missing'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.notEqual(missing.status, 0, 'a name the server no longer has stops the start');
});
