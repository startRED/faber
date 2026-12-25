// What only the screen's checks may ask. The commands the window answers by itself never come here with one; without a window
// they say there is none, as the first engine did.
import { rename, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { LeafFactory } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';

const noWindow = (): never => {
  throw new Fail('error.host.noWindow');
};

export const testing: LeafFactory<'testing'> = () => ({
  handlers: {
    visual_policy: noWindow,
    report_checks: noWindow,
    test_site_probe: noWindow,
    test_host_size: noWindow,
    test_site_refuse_once: noWindow,
    /** Which check starts, kept beside the report: the runner polls it, so it is written whole and renamed into place. */
    async checks_progress({ note }) {
      const out = process.env['FABER_CHECKS_OUT'];
      // The first engine answered this text; only a test run gets here.
      if (!out) throw new Fail('FABER_CHECKS_OUT is not set');
      const stem = out.slice(0, out.length - extname(out).length);
      try {
        await writeFile(`${stem}.progress.part`, note);
        await rename(`${stem}.progress.part`, `${stem}.progress`);
      } catch (e) {
        throw new Fail(e instanceof Error ? e.message : 'error.store.write');
      }
    },
  },
});
