import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMaxDrawdownPct, runBacktest } from '../src/domain/services/backtest-engine.js';

test('calculateMaxDrawdownPct returns expected value', () => {
  const dd = calculateMaxDrawdownPct([10000, 10200, 9900, 9800, 10300]);
  assert.equal(dd, 3.9216);
});

test('runBacktest returns a consistent report shape and non-negative trade counts', () => {
  const ticks = [
    { timestamp: '2026-03-24T00:00:00.000Z', token: 'SOLUSDT', price: 100 },
    { timestamp: '2026-03-24T00:01:00.000Z', token: 'SOLUSDT', price: 101 },
    { timestamp: '2026-03-24T00:02:00.000Z', token: 'SOLUSDT', price: 102.8 },
    { timestamp: '2026-03-24T00:03:00.000Z', token: 'SOLUSDT', price: 101.5 },
    { timestamp: '2026-03-24T00:04:00.000Z', token: 'SOLUSDT', price: 99.7 }
  ];

  const report = runBacktest(ticks, {
    takeProfitPct: 1.2,
    stopLossPct: 0.8,
    entryMovePct: 0.5,
    positionSize: 1,
    maxOpenPositionsPerToken: 2,
    cooldownSeconds: 10,
    feeBps: 5,
    slippageBps: 2,
    startingCapitalUsd: 10000
  });

  assert.ok(report.closedTrades >= 0);
  assert.ok(report.wins + report.losses <= report.closedTrades);
  assert.ok(Number.isFinite(report.maxDrawdownPct));
  assert.ok(Number.isFinite(report.endingCapitalUsd));
  assert.equal(report.tokenReports.length, 1);
  assert.equal(report.tokenReports[0]?.token, 'SOLUSDT');
});

test('runBacktest reports token metrics and supports trailing stop exits', () => {
  const ticks = [
    { timestamp: '2026-03-24T00:00:00.000Z', token: 'SOLUSDT', price: 100 },
    { timestamp: '2026-03-24T00:01:00.000Z', token: 'SOLUSDT', price: 101 },
    { timestamp: '2026-03-24T00:02:00.000Z', token: 'SOLUSDT', price: 102.5 },
    { timestamp: '2026-03-24T00:03:00.000Z', token: 'SOLUSDT', price: 101.7 },
    { timestamp: '2026-03-24T00:00:00.000Z', token: 'BTCUSDT', price: 200 },
    { timestamp: '2026-03-24T00:01:00.000Z', token: 'BTCUSDT', price: 201.4 },
    { timestamp: '2026-03-24T00:02:00.000Z', token: 'BTCUSDT', price: 202.2 },
    { timestamp: '2026-03-24T00:03:00.000Z', token: 'BTCUSDT', price: 201.1 }
  ];

  const report = runBacktest(ticks, {
    takeProfitEnabled: false,
    takeProfitPct: 5,
    stopLossPct: 0.8,
    entryMovePct: 0.5,
    positionSize: 1,
    maxOpenPositionsPerToken: 1,
    cooldownSeconds: 0,
    trailingStopEnabled: true,
    trailingStopActivationPct: 1,
    trailingStopDistancePct: 0.35,
    feeBps: 0,
    slippageBps: 0,
    startingCapitalUsd: 10000
  });

  assert.ok(report.closedTrades >= 1);
  assert.ok(report.trades.some((trade) => trade.reason === 'TRAILING_STOP'));
  assert.equal(report.tokenReports.length, 2);
  const tokenNetPnl = report.tokenReports.reduce((acc, item) => acc + item.netPnlUsd, 0);
  assert.equal(Number(tokenNetPnl.toFixed(6)), report.netPnlUsd);
});
