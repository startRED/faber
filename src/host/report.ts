// The only information put into a problem report; the person sees it before opening the browser.
import { open } from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import type { ProblemReport } from '../shared/host.ts';

const BASE = 'https://github.com/startRED/faber/issues/new';
const CRASHES = 'crashes.jsonl';
const READ_MAX = 256 * 1024;

export interface Details {
  version: string;
  commit: string;
  os: string;
  osVersion: string;
  arch: string;
  shell: string;
  language: string;
  crash?: { kind: string; location: string } | undefined;
}

const safe = (value: string, max: number): string => [...value.replace(/[^A-Za-z0-9._-]/gu, '')].slice(0, max).join('') || 'unknown';

export const buildReport = (d: Details): ProblemReport => {
  const version = safe(d.version, 64);
  const channel = version.includes('-preview.') ? 'preview' : 'stable';
  let environment = `Build commit: ${safe(d.commit, 64)}\nRelease channel: ${channel}\nOperating system: ${safe(d.os, 32)} ${safe(d.osVersion, 64)}\nCPU architecture: ${safe(d.arch, 32)}\nShell: ${safe(d.shell, 32)}\nInterface language: ${safe(d.language, 16)}`;
  if (d.crash) {
    const kind = d.crash.kind === 'panic' || d.crash.kind === 'unclean-exit' ? d.crash.kind : 'unknown';
    environment += `\nCrash kind: ${kind}`;
    // `file:line:column`; only the bare name of a source file goes out, never its folder.
    const [, path, line] = /^([^]*):(\d+):[^:]*$/.exec(d.crash.location) ?? [];
    const file = path?.split(/[\\/]/).at(-1);
    if (file !== undefined && line !== undefined && Number(line) <= 0xffff_ffff && /^[A-Za-z0-9._-]{0,77}\.(rs|ts)$/.test(file)) {
      environment += `\nCrash source file: ${file}\nCrash line: ${Number(line)}`;
    }
  }
  const url = `${BASE}?${new URLSearchParams([['template', 'bug_report.yml'], ['version', version], ['environment', environment]])}`;
  return { version, environment, url };
};

/** contract-request: `since` of src/projects/crash.ts (lane projects). This reads only the two fields the report uses. */
async function lastCrash(dataDir: string): Promise<Details['crash']> {
  try {
    const file = await open(join(dataDir, CRASHES), 'r');
    try {
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(size, READ_MAX));
      await file.read(buffer, 0, buffer.length, size - buffer.length);
      for (const line of buffer.toString('utf8').split('\n').reverse()) {
        try {
          const found = JSON.parse(line) as { kind?: unknown; location?: unknown };
          if (typeof found.kind === 'string') return { kind: found.kind, location: typeof found.location === 'string' ? found.location : '' };
        } catch {
          // A torn or empty line.
        }
      }
    } finally {
      await file.close();
    }
  } catch {
    // No record is no crash to tell of.
  }
  return undefined;
}

const SYSTEMS: Readonly<Record<string, string>> = { win32: 'windows', darwin: 'macos', linux: 'linux' };
/** The digits of what the first engine's library answered: on Windows the major (10 or 11) followed by the build. */
const osVersion = (): string => {
  const release = os.release();
  if (process.platform !== 'win32') return release.replace(/[^0-9.]/g, '');
  const build = release.split('.')[2] ?? '';
  return `${Number(build) >= 22000 ? 11 : 10}${build}`;
};
const ARCHES = ['x86_64', 'amd64', 'x86', 'aarch64', 'arm64', 'arm'];

export const prepareReport = async (dataDir: string, version: string, language: string, includeCrash: boolean): Promise<ProblemReport> =>
  buildReport({
    version,
    // contract-request: the start message has `commit` and `Services` does not.
    commit: process.env['FABER_REPORT_COMMIT'] ?? 'unknown',
    os: SYSTEMS[process.platform] ?? process.platform,
    osVersion: osVersion(),
    arch: ARCHES.includes(os.machine()) ? os.machine() : 'unknown',
    shell: process.versions['electron'] ? 'Electron' : 'unknown',
    language: ['en', 'pt-BR', 'es', 'fr', 'de'].includes(language) ? language : 'unknown',
    crash: includeCrash ? await lastCrash(dataDir) : undefined,
  });
