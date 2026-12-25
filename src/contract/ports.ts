// The interfaces between modules. Filled in wave C of the contract; only `Services`, what handlers receive, is named here.

/** Every service of the engine, built once at start (src/host/main.ts) and passed in: no module reaches for a global. */
export interface Services {
  readonly ports?: never;
}
