// What the screen's test runner asks of the browser (docs/dev/testing.md). The dispatcher answers these in a test run only.
import type { HandlersOf } from '../../contract/handlers.ts';
import { checkedRequest, resultText } from '../../core/browser.ts';
import type { BrowserPane } from '../../host/pane/commands.ts';
import { Fail } from '../../shared/failure.ts';

type Tests = Required<Pick<HandlersOf<'browser'>, 'test_site_probe' | 'test_site_refuse_once' | 'test_app_control' | 'site_go'>>;

export function browserTests(pane: BrowserPane, probe: (asked: { capture: boolean; quick: boolean }) => Promise<unknown>): Tests {
  let refuse = false;
  const go = pane.handlers.site_go;
  return {
    test_site_probe: ({ capture, quick }) => probe({ capture, quick: quick ?? false }) as never,
    /** The next address the person goes to does not open, so the screen's way to try again can be seen. */
    test_site_refuse_once() {
      refuse = true;
    },
    site_go(args, call) {
      if (!refuse) return go?.(args, call) ?? false;
      refuse = false;
      return false;
    },
    /** The agent's own tool, with no agent: it can press what a page or the app shows, so only a run nobody sees has it. */
    async test_app_control({ input, owner }) {
      if (process.env.FABER_HIDDEN !== '1') throw new Fail('error.host.badRequest', 'app control proof requires a hidden test instance');
      if (input === 'crash') {
        await pane.crash();
        return null as never;
      }
      const checked = checkedRequest(input);
      if (!checked.ok) throw new Fail('error.host.badRequest', checked.why);
      const page = await pane.browser.act(owner ?? 'app-control-proof', '', checked.request).catch((error: unknown) => {
        // These words are the ones the agent reads.
        throw new Fail('error.host.badRequest', error instanceof Error ? error.message : String(error));
      });
      const picture = (bytes: Uint8Array | null | undefined) => (bytes ? Buffer.from(bytes).toString('base64') : null);
      return { text: page.text, picture: picture(page.picture), said: resultText(page), shot: page.shot?.length ?? null } as never;
    },
  };
}
