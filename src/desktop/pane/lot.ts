// Where views wait while nobody looks at them. Chromium draws nothing that lies wholly outside a window, and a picture of
// such a page is then never answered. So they wait in a window of their own that no screen shows: it draws, whether Faber's
// window is covered, minimized or hidden, takes no focus and is in neither the taskbar nor Alt+Tab. It exists only while a view is in it.
import { BaseWindow, type WebContentsView } from 'electron';
import { PARKED } from '../../contract/pane.ts';

export interface Lot {
  /** Puts the view here at the size a parked one has, or at `size`. */
  park(view: WebContentsView, size?: { width: number; height: number }): void;
  /** The view is closing, or goes to another window (which takes it from here by itself). */
  leave(view: WebContentsView): void;
  holds(view: WebContentsView): boolean;
}

export function createLot(): Lot {
  const parked = new Set<WebContentsView>();
  let window: BaseWindow | null = null;

  function open(): BaseWindow {
    const { width, height } = PARKED;
    const made = new BaseWindow({
      show: false, x: -32_000, y: -32_000, width, height, frame: false, thickFrame: false, hasShadow: false, focusable: false, skipTaskbar: true,
      // A tool window: Windows leaves it out of Alt+Tab.
      ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
    });
    made.showInactive();
    return made;
  }

  return {
    park(view, size = PARKED) {
      if (!window || window.isDestroyed()) window = open();
      if (!parked.has(view)) window.contentView.addChildView(view);
      parked.add(view);
      view.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
    },
    leave(view) {
      if (!parked.delete(view) || !window || window.isDestroyed()) return;
      window.contentView.removeChildView(view);
      if (parked.size > 0) return;
      window.destroy();
      window = null;
    },
    holds: (view) => parked.has(view),
  };
}
