import { resolved } from '../../core/router.ts';
import type { Services } from '../../contract/ports.ts';
import type { Pick } from '../../shared/model.ts';

/** The pick with the model it starts on when it names none: the one the account recommends. A CLI never starts on its own default. */
export const available = (s: Services, pick: Pick): Pick => {
  const models = s.routing.codexModels();
  return resolved(pick, models.find((model) => model.isDefault)?.id ?? null, models.map((model) => model.id));
};
