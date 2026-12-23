import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSafeNowMs,
  evaluateAccessStatus,
  formatCountdownMs,
  formatMachineCodeFromHex,
  isValidMachineId,
  normalizeMachineId,
  TRIAL_DURATION_MS,
} from './licensingLogic';

test('formatMachineCodeFromHex creates normalized CPU and WEB codes', () => {
  const cpuCode = formatMachineCodeFromHex('CPU', 'abcdef12345678909999');
  assert.equal(cpuCode, 'CPU-ABCD-EF12-3456-7890');
  assert.equal(isValidMachineId(cpuCode), true);

  const webCode = formatMachineCodeFromHex('WEB', '0123456789abcdef');
  assert.equal(webCode, 'WEB-0123-4567-89AB-CDEF');
  assert.equal(isValidMachineId(webCode), true);
  assert.equal(normalizeMachineId(' cpu-ab12-cd34 '), 'CPU-AB12-CD34');
  assert.equal(isValidMachineId('bad!'), false);
});

test('active 1-hour trial allows output and reports exact remaining time', () => {
  const start = 1_700_000_000_000;
  const status = evaluateAccessStatus({
    license: null,
    trial: {
      machineId: 'CPU-1111-2222-3333-4444',
      startedAtMs: start,
      expiresAtMs: start + TRIAL_DURATION_MS,
      blocked: false,
    },
    nowMs: start + 10 * 60 * 1000,
  });

  assert.equal(status.canOutput, true);
  assert.equal(status.mode, 'trial_active');
  assert.equal(status.remainingMs, 50 * 60 * 1000);
  assert.equal(formatCountdownMs(status.remainingMs), '50:00');
});

test('expired 1-hour trial blocks output', () => {
  const start = 1_700_000_000_000;
  const status = evaluateAccessStatus({
    license: null,
    trial: {
      machineId: 'CPU-1111-2222-3333-4444',
      startedAtMs: start,
      expiresAtMs: start + TRIAL_DURATION_MS,
      blocked: false,
    },
    nowMs: start + TRIAL_DURATION_MS + 1000,
  });

  assert.equal(status.canOutput, false);
  assert.equal(status.mode, 'trial_expired');
  assert.equal(status.remainingMs, 0);
});

test('rolling back local PC clock cannot revive an expired trial', () => {
  const start = 1_700_000_000_000;
  const expiredAt = start + TRIAL_DURATION_MS;
  const observedAfterExpiry = expiredAt + 5 * 60 * 1000;
  const fakeEarlierClock = start + 1000;

  assert.equal(
    computeSafeNowMs(fakeEarlierClock, observedAfterExpiry, 0),
    observedAfterExpiry
  );

  const status = evaluateAccessStatus({
    license: null,
    trial: {
      machineId: 'CPU-1111-2222-3333-4444',
      startedAtMs: start,
      expiresAtMs: expiredAt,
      blocked: false,
    },
    nowMs: fakeEarlierClock,
    highWaterMarkMs: observedAfterExpiry,
  });

  assert.equal(status.canOutput, false);
  assert.equal(status.mode, 'trial_expired');
});

test('valid license unlocks output even after trial expired or blocked', () => {
  const start = 1_700_000_000_000;
  const now = start + 2 * TRIAL_DURATION_MS;

  const status = evaluateAccessStatus({
    license: {
      key: 'AAP-TEST-KEY1-2345',
      status: 'active',
      isLifetime: true,
      expiresAtMs: null,
    },
    trial: {
      machineId: 'CPU-1111-2222-3333-4444',
      startedAtMs: start,
      expiresAtMs: start + TRIAL_DURATION_MS,
      blocked: true,
    },
    nowMs: now,
  });

  assert.equal(status.canOutput, true);
  assert.equal(status.mode, 'licensed');
});

test('expired or revoked license blocks output when trial expired', () => {
  const start = 1_700_000_000_000;
  const now = start + 5 * TRIAL_DURATION_MS;

  const expired = evaluateAccessStatus({
    license: {
      key: 'AAP-TEST-KEY1-0001',
      status: 'active',
      isLifetime: false,
      expiresAtMs: now - 60_000,
    },
    trial: {
      machineId: 'CPU-1111-2222-3333-4444',
      startedAtMs: start,
      expiresAtMs: start + TRIAL_DURATION_MS,
      blocked: false,
    },
    nowMs: now,
  });
  assert.equal(expired.canOutput, false);
  assert.equal(expired.mode, 'license_expired');

  const revoked = evaluateAccessStatus({
    license: {
      key: 'AAP-TEST-KEY1-0002',
      status: 'revoked',
      isLifetime: true,
      expiresAtMs: null,
    },
    trial: null,
    nowMs: now,
  });
  assert.equal(revoked.canOutput, false);
  assert.equal(revoked.mode, 'license_revoked');
});

test('revoked license locks output immediately even if free trial is still active', () => {
  const start = 1_700_000_000_000;
  const status = evaluateAccessStatus({
    license: {
      key: 'AAP-LOCK-KEY1-0009',
      status: 'revoked',
      isLifetime: true,
      expiresAtMs: null,
    },
    trial: {
      machineId: 'CPU-1111-2222-3333-4444',
      startedAtMs: start,
      expiresAtMs: start + TRIAL_DURATION_MS,
      blocked: false,
    },
    nowMs: start + 5 * 60 * 1000,
  });

  assert.equal(status.canOutput, false);
  assert.equal(status.mode, 'license_revoked');
  assert.equal(status.remainingMs, 0);
});

test('formatCountdownMs formats hours, minutes, and zero cleanly', () => {
  assert.equal(formatCountdownMs(0), '00:00');
  assert.equal(formatCountdownMs(-5000), '00:00');
  assert.equal(formatCountdownMs(59 * 60 * 1000 + 12_000), '59:12');
  assert.equal(formatCountdownMs(3600_000), '1:00:00');
});
