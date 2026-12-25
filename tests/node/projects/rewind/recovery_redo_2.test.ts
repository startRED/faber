// One of three files that run at the same time: together they end a redo at every write.
import { test } from 'node:test';
import { redoEndsAnywhere } from './cuts.ts';

test('a redo that ended at any write is finished by the next start, files and messages, part 2 of 3', (t) => redoEndsAnywhere(t, 2, 3));
