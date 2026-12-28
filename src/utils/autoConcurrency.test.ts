import test from 'node:test';
import assert from 'node:assert/strict';
import { availableLevels, createAutoController } from './autoConcurrency.ts';

const xeon = { threads: 36, totalRamGB: 32 };

test('levels follow the machine', () => {
  assert.deepEqual(availableLevels(xeon), [2, 4, 6, 8, 12, 16]);
  assert.deepEqual(availableLevels({ threads: 4, totalRamGB: 8 }), [2, 4]);
});

test('stops adding tasks when speed no longer improves', () => {
  let t = 0;
  const ctl = createAutoController(xeon, () => t);
  for (let i = 0; i < 400; i++) {
    t += 100; // constant throughput whatever the limit
    ctl.photoDone(20);
  }
  assert.equal(ctl.limit, 4);
});

test('backs off when RAM runs low', () => {
  let t = 0;
  const ctl = createAutoController(xeon, () => t);
  for (let i = 0; i < 12; i++) ctl.photoDone(1);
  assert.equal(ctl.limit, 3);
});
