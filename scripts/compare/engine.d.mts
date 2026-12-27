export const ROOT: string;
export interface Said {
  readonly event?: { readonly type: string; readonly [name: string]: any };
  readonly order?: { readonly kind: string; readonly [name: string]: any };
}
export interface Call {
  readonly vendor: string;
  readonly pid: number;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly sent: readonly { readonly in: any; readonly at: number }[];
  readonly mismatches: readonly { readonly mismatch: string }[];
}
export function environment(world: string, clis: readonly string[]): Record<string, string | undefined>;
export function calls(world: string): Call[];
export function talks(call: Call): boolean;
export class Engine {
  constructor(kind: 'ts' | 'rust', world: string, clis: readonly string[], site?: string, more?: Readonly<Record<string, string | undefined>>, env?: Readonly<Record<string, string | undefined>>);
  readonly said: Said[];
  readonly running: readonly { readonly conversationId: string; readonly state: string; readonly [name: string]: any }[];
  readonly child: import('node:child_process').ChildProcess;
  readonly stderr: string;
  readonly ended: number | undefined;
  readonly exited: Promise<number>;
  call(command: string, args?: object, by?: string, timeout?: number): Promise<{ readonly ok?: any; readonly error?: any }>;
  when<T>(done: () => T | undefined | false, what: string, timeout?: number): Promise<T>;
  started(): Promise<unknown>;
  heard(part: object, from: number): Promise<Said>;
  idle(quiet?: number): Promise<void>;
  stop(): Promise<number>;
}
