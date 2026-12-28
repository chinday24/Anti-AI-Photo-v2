import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdaptiveConcurrency, concurrencyLimits } from './concurrency';

test('limits follow cores and free memory', () => {
  const xeon = { threads: 36, totalMemGB: 32, freeMemGB: 22 };
  assert.equal(concurrencyLimits(xeon, 'balanced').max, 18);
  assert.equal(concurrencyLimits(xeon, 'performance').max, 32);
  assert.equal(concurrencyLimits({ threads: 4, totalMemGB: 8, freeMemGB: 3.5 }, 'balanced').max, 1);
});

test('stops adding workers when speed stops improving, backs off on low memory', () => {
  const a = new AdaptiveConcurrency(6, 18);
  let t = 0;
  // throughput saturates at 8 workers
  for (let i = 0; i < 600; i++) a.record((t += 1000 / Math.min(a.limit, 8)));
  assert.ok(a.limit >= 8 && a.limit <= 10, String(a.limit));
  const before = a.limit;
  a.record((t += 100), 1);
  assert.ok(a.limit < before);
});
