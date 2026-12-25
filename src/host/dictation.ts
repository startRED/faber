// What the dictation commands answer: the settings and the app's language decide what is heard.
import { DICTATION_LANGUAGES } from '../core/model.ts';
import { MODELS, choose, downloadSize, recommended } from '../engine/dictation/models.ts';
import type { DictationStatus } from '../shared/host.ts';
import type { Settings } from '../shared/model.ts';

/** The person's own pick, else the app's language when the recogniser knows it, else it detects. */
export function languageFor(settings: Settings, app: string): string {
  const code = settings.dictation?.language ?? (app.split(/[-_]/)[0] ?? '').toLowerCase();
  return DICTATION_LANGUAGES.includes(code) ? code : 'auto';
}

export interface KitFacts {
  /** Whether it can be installed here, and with what. */
  readonly available: boolean;
  readonly uv: boolean;
  readonly size: number;
}

export function statusOf(settings: Settings, app: string, there: readonly string[], loaded: string | null, pc: { cores: number; freeMb: number }, kit: KitFacts): DictationStatus {
  const language = languageFor(settings, app);
  const best = recommended(pc.cores, pc.freeMb, language);
  return {
    kit: { installed: there.includes('tiny'), available: kit.available, uv: kit.uv, size: kit.size },
    models: MODELS.map((m) => ({ id: m.id, installed: there.includes(m.id), size: downloadSize(m), recommended: m.id === best })),
    chosen: choose(settings.dictation?.model, there, pc.cores, pc.freeMb, language)?.id ?? null,
    loaded,
    cores: pc.cores,
    freeMb: pc.freeMb,
    device: settings.dictation?.device ?? null,
  };
}
