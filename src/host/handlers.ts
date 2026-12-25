// Every module's handlers, merged. A lane fills its own file in handlers/ and leaves this one alone.
import type { AllHandlers } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { appHandlers } from './handlers/app.ts';
import { browserHandlers } from './handlers/browser.ts';
import { changesHandlers } from './handlers/changes.ts';
import { conversationsHandlers } from './handlers/conversations.ts';
import { dictationHandlers } from './handlers/dictation.ts';
import { helpersHandlers } from './handlers/helpers.ts';
import { localHandlers } from './handlers/local.ts';
import { projectsHandlers } from './handlers/projects.ts';
import { shellHandlers } from './handlers/shell.ts';
import { storageHandlers } from './handlers/storage.ts';
import { terminalsHandlers } from './handlers/terminals.ts';
import { testingHandlers } from './handlers/testing.ts';
import { toolsHandlers } from './handlers/tools.ts';
import { turnsHandlers } from './handlers/turns.ts';

export const allHandlers = (services: Services): AllHandlers => ({
  ...appHandlers(services),
  ...browserHandlers(services),
  ...changesHandlers(services),
  ...conversationsHandlers(services),
  ...dictationHandlers(services),
  ...helpersHandlers(services),
  ...localHandlers(services),
  ...projectsHandlers(services),
  ...shellHandlers(services),
  ...storageHandlers(services),
  ...terminalsHandlers(services),
  ...testingHandlers(services),
  ...toolsHandlers(services),
  ...turnsHandlers(services),
});
