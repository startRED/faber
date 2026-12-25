// The update's requests in Electron.
import { session } from 'electron';
import { proxyFor, publicFetch } from '../../lib/public_request.ts';
import { updateFetch } from './route.ts';

export const UPDATES = 'faber-updates';
/** In a session of its own: the screen's lets nothing but a drawn page reach the network (screen.ts). */
export const fetchUpdate = updateFetch({ said: (host) => proxyFor(host), named: publicFetch, system: (url, init) => session.fromPartition(UPDATES).fetch(url, init) });
