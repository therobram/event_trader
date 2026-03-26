import test from 'node:test';
import assert from 'node:assert/strict';
import { RiskManager } from '../src/domain/services/risk-manager.js';

test('RiskManager blocks entry when exposure exceeds configured cap', () => {
  const manager = new RiskManager({
    maxDailyLossUsd: 150,
    maxConcurrentExposureUsd: 500,
    circuitBreakerMinutes: 30
  });

  const decision = manager.evaluateEntry(
    {
      dailyRealizedPnlUsd: -10,
      openExposureUsd: 490,
      circuitBreakerUntil: null,
      nowUnixMs: Date.now()
    },
    20
  );

  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'Max concurrent exposure reached');
});

test('RiskManager activates circuit breaker when max daily loss is breached', () => {
  const nowUnixMs = Date.now();
  const manager = new RiskManager({
    maxDailyLossUsd: 150,
    maxConcurrentExposureUsd: 500,
    circuitBreakerMinutes: 30
  });

  const decision = manager.evaluateEntry(
    {
      dailyRealizedPnlUsd: -170,
      openExposureUsd: 100,
      circuitBreakerUntil: null,
      nowUnixMs
    },
    10
  );

  assert.equal(decision.allowed, false);
  assert.equal(decision.shouldSetCircuitBreaker, true);
  assert.ok((decision.circuitBreakerUntil ?? 0) > nowUnixMs);
});
