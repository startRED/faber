import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../src-tauri/src/themes.json';
import { Ambient } from '../../ui/Ambient.tsx';
import { appliedLook, applyLook, watchSystem } from '../../ui/appearance.ts';
import { keepRoot, sala } from './appearance.check.ts';
import { check, equal, ok } from './check.ts';

// The quiet life of the two homes (docs/design/looks.md, "Motion"): a light behind
// each home, and none of it with reduced motion or with no motion; a hidden window pauses every CSS animation.

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `body` with the page wearing a look of this motion level, and puts the page back after. */
async function withMotion(motion: 'full' | 'reduced' | 'none', body: () => Promise<void>) {
  const restore = keepRoot();
  const saved = appliedLook();
  try {
    await applyLook(sala({ motion }));
    await body();
  } finally {
    if (saved) await applyLook(saved);
    restore();
  }
}

check('idle: a hidden window pauses every CSS animation', () => withMotion('full', async () => {
  const root = document.documentElement;
  const stop = watchSystem();
  const hide = (value: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const probe = document.createElement('span');
  probe.className = 'cursor';
  document.body.append(probe);
  try {
    equal(getComputedStyle(probe).animationPlayState, 'running');
    hide(true);
    await settle();
    equal(getComputedStyle(probe).animationPlayState, 'paused', 'hidden: even an animation the effects know nothing about stops');
    hide(false);
    await settle();
    equal(getComputedStyle(probe).animationPlayState, 'running');
  } finally {
    probe.remove();
    Reflect.deleteProperty(document, 'hidden');
    root.classList.remove('hidden-win');
    stop();
  }
}));

check('idle: a look with no effects of its own gets a drifting light, off with the ambient switch and with reduced motion', async () => {
  const bare = (motion: 'full' | 'reduced', ambient: boolean) => {
    const look = sala({ motion });
    look.vars = { ...look.vars, 'amb-beam': 'none', 'amb-loom': 'none', 'amb-flow': 'none' };
    look.effects = { ambient, texture: true, glow: true };
    return look;
  };
  const restore = keepRoot();
  const saved = appliedLook();
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:500px';
  document.body.append(host);
  const dispose = render(() => createComponent(Ambient, { vendors: ['claude'], avoid: () => [], variant: 'chat' }), host);
  try {
    await applyLook(bare('full', true));
    await settle();
    const light = host.querySelector<HTMLElement>('.amb-drift')!;
    equal(getComputedStyle(light).display, 'block', 'a plain look has a light');
    equal(getComputedStyle(light).animationName, 'drift');
    await applyLook(bare('full', false));
    await settle();
    equal(getComputedStyle(light).display, 'none', 'the ambient switch turns it off');
    await applyLook(bare('reduced', true));
    await settle();
    equal(getComputedStyle(light).animationName, 'none', 'reduced motion stops it');
    await applyLook(sala());
    await settle();
    equal(getComputedStyle(light).display, 'none', 'a look with its own effect does not add a second light');
  } finally {
    dispose();
    host.remove();
    if (saved) await applyLook(saved);
    restore();
  }
});

check('idle: a project home has no beam of light, the chat home keeps its own', async () => {
  const restore = keepRoot();
  const saved = appliedLook();
  const beam = async (variant: 'chat' | 'project') => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:1200px;height:600px';
    document.body.append(host);
    const dispose = render(() => createComponent(Ambient, { vendors: [], avoid: () => [], variant }), host);
    try {
      await settle();
      return [...host.querySelectorAll<HTMLElement>('.amb-beam, .amb-glow')].filter((el) => el.getClientRects().length > 0).length;
    } finally {
      dispose();
      host.remove();
    }
  };
  try {
    await applyLook(sala());
    ok((await beam('chat')) > 0, 'the chat home has its beam');
    equal(await beam('project'), 0, 'a project screen is a place to work: no beam and no glow');
  } finally {
    if (saved) await applyLook(saved);
    restore();
  }
});
