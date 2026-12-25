// Who the person is, told to a site only when they say so. Electron asks these of the whole program, so every page is covered:
// the one the person looks at gets a question, any other a refusal.
import { app } from 'electron';
import type { Views } from './views.ts';

export function guardIdentity(views: Pick<Views, 'certificate'>): void {
  // Without this, Chromium sends the first certificate of this Windows to whoever asks, with the person's name in it.
  app.on('select-client-certificate', (event, contents, address, list, done) => {
    event.preventDefault();
    void (contents ? views.certificate(contents, address, list) : Promise.resolve(null)).catch(() => null)
      .then((picked) => (picked ? done(picked) : done()));
  });
}
