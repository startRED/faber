import themes from '../../src-tauri/src/themes.json';
import { frames } from './check.ts';

/** Draws markup with the real stylesheet and the factory look in a window of this size, whatever size the test window has, so
 * the width rules (`@media`) answer to it. The markup does not move on its own: components are drawn by `outerHTML`. */
export async function atSize<T>(width: number, height: number, html: string, look: (page: Document) => T): Promise<T> {
  const frame = document.createElement('iframe');
  frame.style.cssText = `position:fixed;top:0;left:0;width:${width}px;height:${height}px;border:0`;
  document.body.append(frame);
  try {
    const page = frame.contentDocument!;
    const style = page.createElement('style');
    style.textContent = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join('\n');
    page.head.append(style);
    page.documentElement.dataset.motion = 'none';
    for (const [name, value] of Object.entries(themes.css.base)) page.documentElement.style.setProperty(`--${name}`, value);
    page.body.innerHTML = html;
    await frames();
    return look(page);
  } finally {
    frame.remove();
  }
}
