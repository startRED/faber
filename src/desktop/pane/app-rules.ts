// The rules of an agent's own view of the app, with no Electron: what it may ask, which events its page hears, and when the
// view ends. It never controls the window of the person.
import { realpathSync } from 'node:fs';
import path from 'node:path';

export type AppAction = 'read' | 'click' | 'type' | 'scroll' | 'screenshot' | 'close' | 'mic';
export type AppInput = { app: string; action: AppAction; ref: number; text: string; up: boolean; size: { width: number; height: number } | null };

const KEYS = new Set(['app', 'action', 'ref', 'text', 'up', 'size']);
const ACTIONS = new Set(['read', 'click', 'type', 'scroll', 'screenshot', 'close']);

/** What the agent asked, checked. `testing` is a hidden test run, the only one that knows `faber-test` and `mic`. */
export function appInput(given: unknown, testing: boolean): AppInput {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new Error('invalid app request');
  const asked = given as Record<string, unknown>;
  if (Object.keys(asked).some((key) => !KEYS.has(key))) throw new Error('unknown app argument');
  const app = testing ? 'faber-test' : 'faber-live';
  if (asked.app !== app) throw new Error('explicit app target does not match this backend');
  const { action = 'read', ref, text, up, size } = asked;
  if (typeof action !== 'string') throw new Error('invalid action');
  if (!ACTIONS.has(action) && !(testing && action === 'mic')) throw new Error('unsupported app action');
  const numbered = Number.isInteger(ref) && (ref as number) > 0 && (ref as number) <= 0xffff_ffff;
  if ((action === 'click' || action === 'type') && !numbered) throw new Error('read first and use an element number');
  if (action === 'type' && (typeof text !== 'string' || [...text].length > 2000)) throw new Error('text must be at most 2000 characters');
  if (up !== undefined && typeof up !== 'boolean') throw new Error('up must be boolean');
  return { app, action: action as AppAction, ref: numbered ? (ref as number) : 0, text: typeof text === 'string' ? text : '', up: up === true, size: sizeOf(size) };
}

function sizeOf(size: unknown): AppInput['size'] {
  if (size === undefined) return null;
  const [, width, height] = /^(\d{1,9})x(\d{1,9})$/.exec(typeof size === 'string' ? size : '') ?? [];
  if (width === undefined) throw new Error('invalid size');
  const box = { width: Number(width), height: Number(height) };
  if (Object.values(box).some((side) => side < 300 || side > 2560)) throw new Error('size must be 300..2560');
  return box;
}

type Event = { type?: unknown; conversationId?: unknown; message?: { status?: unknown } | null };
const eventOf = (event: unknown): Event => (typeof event === 'object' && event !== null ? event : {});

/** Whether `event` ends the work of `owner`, and its view of the app with it. */
export function eventFinishes(event: unknown, owner: string): boolean {
  const { type, conversationId, message } = eventOf(event);
  return conversationId === owner && type === 'message' && ['done', 'stopped', 'error'].includes(String(message?.status));
}

const OWN = new Set(['commands', 'message', 'asides', 'queue', 'context', 'contextParts', 'plan', 'halted']);
const SHARED = new Set(['list', 'catalog', 'settings', 'quota', 'usage', 'lagged']);

/** Whether the page an agent controls may hear `event`: what is its conversation's own, and what names none. */
export function eventAllowed(event: unknown, owner: string): boolean {
  const { type, conversationId } = eventOf(event);
  if (typeof type !== 'string') return false;
  return OWN.has(type) ? conversationId === owner : SHARED.has(type) && conversationId === undefined;
}

/** The real place of `folder`, in lower case, links and junctions followed; the part that does not exist yet as written. */
function realFolder(folder: string): string {
  try {
    return realpathSync.native(folder).toLowerCase();
  } catch (error) {
    const parent = path.dirname(folder);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === folder) throw error;
    return path.join(realFolder(parent), path.basename(folder).toLowerCase());
  }
}

const inside = (folder: string, other: string): boolean => {
  const way = path.relative(other, folder);
  return way === '' || (way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way));
};
/** Whether neither folder holds the other. */
export const disjoint = (a: string, b: string): boolean => !inside(a, b) && !inside(b, a);

/** Whether a test's data is apart from the person's, wherever links lead. One that cannot be told is not. */
export function isolatedData(data: string, normal: string): boolean {
  try {
    return disjoint(realFolder(data), realFolder(normal));
  } catch {
    return false;
  }
}

/** The commands an agent's page asks under another name: the state and the conversation as an agent may see them. */
export const agentCommandName = (command: string): string => ({ state: 'app_control_state', open: 'app_control_open' })[command] ?? command;

const CONTROL = `const n=globalThis.__appRefs?.nodes.get(REF)`;

/** Finds control `ref` of the last reading, unchanged and reachable, and answers its middle; null when it is not. */
export const pointOf = (ref: number, typing: boolean): string => `(() => { try { ${CONTROL.replace('REF', String(ref))};
 if(!n||!n.el.isConnected) return null; const el=n.el;
 if(el.matches(':disabled,[readonly],[aria-disabled="true"],input[type="password"],[autocomplete*="password"],[autocomplete="one-time-code"]')) return null;
 if(${typing} && !el.matches('textarea,input:not([type]),input[type="text"],input[type="search"],input[type="email"],input[type="url"],[contenteditable="true"]')) return null;
 const label=(el.getAttribute('aria-label')||el.innerText||el.getAttribute('placeholder')||el.getAttribute('name')||el.tagName).slice(0,160);
 if(label!==n.label||el.getAttribute('role')!==n.role) return null;
 const b=el.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
 if(x<0||y<0||x>=innerWidth||y>=innerHeight||!el.contains(document.elementFromPoint(x,y))) return null;
 return {x,y}; } catch { return null; } })()`;

/** Whether control `ref` has the focus and takes words. */
export const focusedOn = (ref: number): string => `(() => { ${CONTROL.replace('REF', String(ref))}; return !!n && document.activeElement===n.el && !n.el.matches(':disabled,[readonly]'); })()`;

/** The screen really mounted, waited for up to 8 s: its loaded page and its first commands come before its first drawing. */
export const MOUNTED = `new Promise((done) => {
 const until = Date.now() + 8000;
 const look = () => {
  const up = !!document.querySelector('#root')?.children.length && !document.getElementById('first');
  if (up || Date.now() > until) done(up); else setTimeout(look, 50);
 };
 look();
})`;
export const PAINTED = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))';

/** The page's words and its controls, each under a number that stays its own. */
export const SNAPSHOT = `(() => {
 const s = globalThis.__appRefs ||= {next:0, ids:new WeakMap(), nodes:new Map()};
 s.nodes.clear();
 const rows = [];
 for (const el of document.querySelectorAll('button,a,input,textarea,select,[role="button"],[role="option"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[contenteditable="true"]')) {
  const b=el.getBoundingClientRect(); if (!b.width || !b.height || b.bottom<0 || b.top>innerHeight) continue;
  if (el.matches('input[type="password"],input[autocomplete*="password"],input[autocomplete="one-time-code"]')) continue;
  let id=s.ids.get(el); if (!id) {id=++s.next;s.ids.set(el,id);}
  const label=(el.getAttribute('aria-label')||el.innerText||el.getAttribute('placeholder')||el.getAttribute('name')||el.tagName).slice(0,160);
  s.nodes.set(id,{el,label,role:el.getAttribute('role')}); rows.push(id+' '+el.tagName+' '+label); if(rows.length>=500) break;
 }
 return {title:document.title,text:document.body.innerText.slice(0,18000)+'\\n'+rows.join('\\n')};
})()`;

/** What the page is told when it asks for the microphone and the camera, for the test that both stay refused. */
export const MIC_PROOF = `(async () => {
 const ask = constraints => navigator.mediaDevices.getUserMedia(constraints).then(s => { s.getTracks().forEach(t => t.stop()); return 'granted'; }, e => e.name);
 return { microphone: await ask({ audio: true }), camera: await ask({ video: true }) };
})()`;

/** The last view's data goes before the next one opens. What failed is tried again at each opening. */
export function cleanBetween(wipe: () => Promise<void>): { dirty(): void; clean(): Promise<void> } {
  let last = Promise.resolve();
  const dirty = () => {
    last = wipe();
    last.catch(() => {});
  };
  return {
    dirty,
    clean: () => last.catch(() => {
      dirty();
      return last;
    }),
  };
}
