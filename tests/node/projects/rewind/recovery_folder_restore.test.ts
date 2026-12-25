// One of four files that run at the same time, each with one way and one step of a file and a folder that change places.
import { test } from 'node:test';
import { placesEndAnywhere } from './cuts.ts';

test('a folder that became a file loses nothing at any write a restore ends at', (t) => placesEndAnywhere(t, 'folder', 'restore'));
