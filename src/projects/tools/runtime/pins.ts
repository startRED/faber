// What a runtime's descriptor must say before anything of it is trusted: an official address, a digest, a size and a command
// inside its own folder.
import { Fail } from '../../../shared/failure.ts';
import type { ToolRuntime } from '../../../shared/projects.ts';
import { validateUrl } from '../../../store/install.ts';
import { isPin, portablePath } from '../names.ts';

/** One download of the catalog. */
export const FILE_LIMIT = 400 * 1024 * 1024;
const CAPABILITIES = new Set(['tts', 'align', 'music', 'sfx', 'qa', 'computer']);
const pythonVersion = (version: string): boolean => {
  const parts = version.split('.');
  return parts.length === 3 && parts.every((part) => /^\d+$/.test(part) && Number(part) <= 0xffff);
};

export function validateRuntime({ sha256, size, command, capability, python, weights_license, min_vram_mb, source }: ToolRuntime): void {
  const computer = capability === 'computer';
  const right = isPin(sha256) && size > 0 && size <= FILE_LIMIT && portablePath(command) && CAPABILITIES.has(capability) && computer === (python !== undefined)
    && (computer || weights_license !== '') && (python === undefined || pythonVersion(python)) && min_vram_mb !== 0;
  if (!right) throw new Fail('error.tools.digest');
  try {
    validateUrl(source);
  } catch {
    throw new Fail('error.tools.host');
  }
}
