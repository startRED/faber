// How the engine's memory is collected. Imported before anything else of the engine, so that nothing is made under other rules.
//
// Left alone, V8 lets the space for new objects grow to 64 MB while the engine starts and gives it back only after half a
// minute in which nothing is made, and lets what is dropped pile up until it is several times what is held. The engine reads
// whole conversations and lets them go, so it weighed 210 MB with 27 in use. A small space for what is new and an earlier
// collection of the rest cost some processor time, in many short pauses instead of a few long ones.
//
// A utility process takes neither `execArgv` nor the `js-flags` of the app for its own heap, which exists before the first
// line runs. V8 reads the first and the last each time it decides, and `--max-semi-space-size` when a worker thread is made.
import { setFlagsFromString } from 'node:v8';

for (const flag of ['--semi-space-growth-factor=1', '--max-semi-space-size=2', '--heap-growing-percent=50']) setFlagsFromString(flag);
