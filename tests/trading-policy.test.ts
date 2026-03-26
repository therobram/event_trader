import test from 'node:test';
import assert from 'node:assert/strict';
import { Position } from '../src/domain/entities/position.js';
import { TradingPolicy } from '../src/domain/services/trading-policy.js';

const baseConfig = {
  takeProfitEnabled: true,
  takeProfitPct: 1.5,
  stopLossPct: 1.0,
  entryMovePct: 0.5,
  positionSize: 1,
  maxOpenPositionsPerToken: 2
};

test('TradingPolicy opens entry when move threshold is met and below max positions', () => {
  const policy = new TradingPolicy(baseConfig);
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 1,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-1'
  });
  assert.ok(signal);
  assert.equal(signal?.side, 'BUY');
  assert.equal(signal?.reason, 'ENTRY');
});

test('TradingPolicy blocks entry when max positions per token is reached', () => {
  const policy = new TradingPolicy(baseConfig);
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 2,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-2'
  });
  assert.equal(signal, null);
});

test('TradingPolicy blocks entry on downward price move (directional filter)', () => {
  const policy = new TradingPolicy(baseConfig);
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 98, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-3'
  });
  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when price is below EMA (trend filter)', () => {
  const policy = new TradingPolicy({ ...baseConfig, emaFilterEnabled: true });
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-4',
    ema: 110
  });
  assert.equal(signal, null);
});

test('TradingPolicy allows entry when price is above EMA (uptrend confirmed)', () => {
  const policy = new TradingPolicy({ ...baseConfig, emaFilterEnabled: true });
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-5',
    ema: 95
  });
  assert.ok(signal);
  assert.equal(signal?.side, 'BUY');
});

test('TradingPolicy blocks entry when fast EMA is below slow EMA', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    emaFilterEnabled: true,
    regimeFilterEnabled: true,
    requireFastEmaAboveSlowEma: true
  });

  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-6',
    ema: 101,
    slowEma: 103
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when EMA slope is not positive', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    emaFilterEnabled: true,
    regimeFilterEnabled: true,
    requirePositiveEmaSlope: true
  });

  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-7',
    ema: 101,
    previousEma: 101.2
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when higher timeframe is below its EMA', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    higherTimeframeFilterEnabled: true,
  });

  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-7b',
    higherTimeframeEma: 105,
    higherTimeframeClose: 103,
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when momentum confirmation is missing', () => {
  const policy = new TradingPolicy({ ...baseConfig, momentumConfirmationTicks: 2 });
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-8',
    recentPrices: [100, 99.8, 102]
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when volatility is below threshold', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    volatilityLookbackTicks: 4,
    minVolatilityPct: 1.2
  });
  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 100.5, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-9',
    recentPrices: [100, 100.2, 100.1, 100.5]
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when price is too extended above EMA', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    emaFilterEnabled: true,
    maxDistanceFromEmaPct: 1.5,
  });

  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 103, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-9b',
    ema: 100.5,
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks entry when relative volume is weak', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    volumeLookbackTicks: 4,
    minRelativeVolumeRatio: 1.2,
  });

  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 101, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-9c',
    recentVolumes: [100, 110, 105, 90],
  });

  assert.equal(signal, null);
});

test('TradingPolicy blocks alt entry when BTC benchmark is not aligned', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    requireBenchmarkAlignment: true,
    benchmarkToken: 'BTCUSDT',
  });

  const signal = policy.shouldEnter({
    tick: { token: 'SOLUSDT', price: 101, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-9d',
    benchmarkPrice: 60000,
    benchmarkEma: 60100,
    benchmarkSlowEma: 60200,
  });

  assert.equal(signal, null);
});

test('TradingPolicy exits with trailing stop after pullback from peak', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: false,
    trailingStopEnabled: true,
    trailingStopActivationPct: 1,
    trailingStopDistancePct: 0.5
  });

  const position = Position.open({
    token: 'SOLUSDT',
    entryPrice: 100,
    quantity: 1,
    openedAt: '2026-03-24T10:00:00.000Z'
  }).withPeakPrice(102);

  const signal = policy.evaluateExit(
    position,
    { token: 'SOLUSDT', price: 101.4, timestamp: '2026-03-24T10:05:00.000Z' },
    'evt-10'
  );

  assert.ok(signal);
  assert.equal(signal?.reason, 'TRAILING_STOP');
});

test('TradingPolicy takes profit when candle high reaches target intrabar', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: true,
    takeProfitPct: 1,
    trailingStopEnabled: false,
  });

  const position = Position.open({
    token: 'SOLUSDT',
    entryPrice: 100,
    quantity: 1,
    openedAt: '2026-03-24T10:00:00.000Z'
  });

  const signal = policy.evaluateExit(
    position,
    {
      token: 'SOLUSDT',
      price: 100.2,
      high: 101.2,
      low: 99.9,
      close: 100.2,
      timestamp: '2026-03-24T10:05:00.000Z'
    },
    'evt-11'
  );

  assert.ok(signal);
  assert.equal(signal?.reason, 'TAKE_PROFIT');
  assert.equal(signal?.price, 101);
});

test('TradingPolicy exits at break-even after ATR activation pullback', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    breakEvenEnabled: true,
    breakEvenActivationAtrMultiplier: 1,
    breakEvenOffsetPct: 0.05,
    trailingStopEnabled: false,
  });

  const position = Position.open({
    token: 'SOLUSDT',
    entryPrice: 100,
    quantity: 1,
    openedAt: '2026-03-24T10:00:00.000Z'
  }).withPeakPrice(101.5);

  const signal = policy.evaluateExit(
    position,
    {
      token: 'SOLUSDT',
      price: 100.1,
      high: 101.0,
      low: 99.95,
      close: 100.1,
      atr: 1,
      timestamp: '2026-03-24T10:10:00.000Z'
    },
    'evt-12'
  );

  assert.ok(signal);
  assert.equal(signal?.reason, 'TRAILING_STOP');
  assert.equal(signal?.price, 100.05);
});

test('TradingPolicy uses ATR trailing stop price when enabled', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: false,
    atrExitEnabled: true,
    atrTrailingMultiplier: 2,
    trailingStopEnabled: true,
    trailingStopActivationPct: 1,
    trailingStopDistancePct: 0.5,
  });

  const position = Position.open({
    token: 'SOLUSDT',
    entryPrice: 100,
    quantity: 1,
    openedAt: '2026-03-24T10:00:00.000Z'
  }).withPeakPrice(104);

  const signal = policy.evaluateExit(
    position,
    {
      token: 'SOLUSDT',
      price: 102.2,
      high: 103.2,
      low: 101.9,
      close: 102.2,
      atr: 1,
      timestamp: '2026-03-24T10:12:00.000Z'
    },
    'evt-13'
  );

  assert.ok(signal);
  assert.equal(signal?.reason, 'TRAILING_STOP');
  assert.equal(signal?.price, 102);
});

test('TradingPolicy blocks entry when price is more than maxDrawdownFromRollingHighPct below rolling high', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    rollingHighLookbackTicks: 20,
    maxDrawdownFromRollingHighPct: 10,
  });
  // Precio actual = 88, rolling high = 100 → drawdown = 12% >= 10% → bloquear
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 89, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 87,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-rh-1',
    rollingHighPrice: 100,
  });
  assert.equal(signal, null);
});

test('TradingPolicy allows entry when drawdown from rolling high is below threshold', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    rollingHighLookbackTicks: 20,
    maxDrawdownFromRollingHighPct: 10,
  });
  // Precio actual = 97, rolling high = 100 → drawdown = 3% < 10% → permitir
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 103, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-rh-2',
    rollingHighPrice: 104,
  });
  assert.ok(signal);
  assert.equal(signal?.reason, 'ENTRY');
});

test('TradingPolicy skips rolling high filter when rollingHighPrice is null', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    rollingHighLookbackTicks: 20,
    maxDrawdownFromRollingHighPct: 10,
  });
  // Sin rollingHighPrice → filtro deshabilitado → permitir entrada
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-rh-3',
    rollingHighPrice: null,
  });
  assert.ok(signal);
  assert.equal(signal?.reason, 'ENTRY');
});

// ─── RSI overbought filter ─────────────────────────────────────────────────

test('TradingPolicy blocks entry when RSI is above overbought threshold', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    rsiPeriod: 14,
    rsiOverboughtThreshold: 70,
  });
  // RSI = 75 → mercado sobrecomprado → no entrar
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-rsi-1',
    rsi: 75,
  });
  assert.equal(signal, null);
});

test('TradingPolicy allows entry when RSI is below overbought threshold', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    rsiPeriod: 14,
    rsiOverboughtThreshold: 70,
  });
  // RSI = 60 → momentum activo pero no agotado → permitir entrada
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-rsi-2',
    rsi: 60,
  });
  assert.ok(signal);
  assert.equal(signal?.reason, 'ENTRY');
});

// ─── ATR-based take profit ─────────────────────────────────────────────────

test('TradingPolicy exits at ATR take profit when high reaches target', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: false,   // fixed % TP desactivado
    atrExitEnabled: true,
    takeProfitAtrMultiplier: 3, // TP = entry + 3×ATR
    trailingStopEnabled: false,
  });
  // entry=100, ATR=1 → TP price = 103. High de la vela = 103.5 → debe salir
  const position = Position.open({
    token: 'BTCUSDT', entryPrice: 100, quantity: 1, openedAt: '2026-03-24T10:00:00.000Z'
  });
  const signal = policy.evaluateExit(
    position,
    { token: 'BTCUSDT', price: 102, high: 103.5, low: 101, close: 102, atr: 1, timestamp: '2026-03-24T10:05:00.000Z' },
    'evt-atrtp-1'
  );
  assert.ok(signal);
  assert.equal(signal?.reason, 'TAKE_PROFIT');
  assert.equal(signal?.price, 103);
});

test('TradingPolicy does not exit at ATR TP when high is below target', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: false,
    atrExitEnabled: true,
    takeProfitAtrMultiplier: 3,
    trailingStopEnabled: false,
  });
  // entry=100, ATR=1 → TP price = 103. High = 102.5 → NO salir
  const position = Position.open({
    token: 'BTCUSDT', entryPrice: 100, quantity: 1, openedAt: '2026-03-24T10:00:00.000Z'
  });
  const signal = policy.evaluateExit(
    position,
    { token: 'BTCUSDT', price: 102, high: 102.5, low: 101, close: 102, atr: 1, timestamp: '2026-03-24T10:05:00.000Z' },
    'evt-atrtp-2'
  );
  assert.equal(signal, null);
});

// ─── Position age timeout (time stop) ─────────────────────────────────────

test('TradingPolicy closes stale position when maxPositionAgeTicks is reached', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: false,
    trailingStopEnabled: false,
    maxPositionAgeTicks: 24,
  });
  const position = Position.open({
    token: 'BTCUSDT', entryPrice: 100, quantity: 1, openedAt: '2026-03-24T10:00:00.000Z'
  });
  // positionAgeTicks = 30 >= 24 → time stop
  const signal = policy.evaluateExit(
    position,
    { token: 'BTCUSDT', price: 100.2, timestamp: '2026-03-25T10:00:00.000Z' },
    'evt-ts-1',
    30
  );
  assert.ok(signal);
  assert.equal(signal?.reason, 'TIME_STOP');
});

test('TradingPolicy keeps position open when age is below maxPositionAgeTicks', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    takeProfitEnabled: false,
    trailingStopEnabled: false,
    maxPositionAgeTicks: 24,
  });
  const position = Position.open({
    token: 'BTCUSDT', entryPrice: 100, quantity: 1, openedAt: '2026-03-24T10:00:00.000Z'
  });
  // positionAgeTicks = 10 < 24 → mantener abierta
  const signal = policy.evaluateExit(
    position,
    { token: 'BTCUSDT', price: 100.2, timestamp: '2026-03-24T18:00:00.000Z' },
    'evt-ts-2',
    10
  );
  assert.equal(signal, null);
});

// ─── Macro Daily EMA filter (regime — no longs in secular bear) ─────────────────────

test('TradingPolicy blocks entry when price is below macro daily EMA', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    macroDailyEmaFilterEnabled: true,
    macroDailyEmaPeriod: 200,
  });
  // price=102 (2% up from 100 → satisfies entryMovePct=0.5%), but below macro EMA
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-macro-1',
    macroDailyEma: 110,  // price 102 < EMA 110 → secular bear → block
  });
  assert.equal(signal, null);
});

test('TradingPolicy allows entry when price is above macro daily EMA', () => {
  const policy = new TradingPolicy({
    ...baseConfig,
    macroDailyEmaFilterEnabled: true,
    macroDailyEmaPeriod: 200,
  });
  // price=102 > macro EMA=95 → bull regime → allow
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 102, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 100,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-macro-2',
    macroDailyEma: 95,  // price 102 > EMA 95 → bull → allow
  });
  assert.ok(signal);
  assert.equal(signal?.side, 'BUY');
});

test('TradingPolicy uses positionRiskPct to compute quantity dynamically', () => {
  // positionRiskPct=20, currentCapitalUsd=1000 → effectivePositionUsd=200
  // price=100 → quantity = 200/100 = 2
  const policy = new TradingPolicy({
    ...baseConfig,
    positionRiskPct: 20,
  });
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 100, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 98,  // 2% move → satisfies entryMovePct=0.5%
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-risk-1',
    currentCapitalUsd: 1000,
  });
  assert.ok(signal);
  assert.equal(signal?.quantity, 2);  // 1000 * 20% / 100 = 2
});

test('TradingPolicy falls back to positionSize when positionRiskPct=0 and no positionUsd', () => {
  // positionRiskPct=0 (disabled) and no positionUsd → use positionSize=1
  const policy = new TradingPolicy({
    ...baseConfig,
    positionRiskPct: 0,
    positionSize: 1,
  });
  const signal = policy.shouldEnter({
    tick: { token: 'BTCUSDT', price: 100, timestamp: '2026-03-24T10:00:00.000Z' },
    lastSeenPrice: 98,
    openPositionsCount: 0,
    cooldownUntil: null,
    nowUnixMs: Date.parse('2026-03-24T10:00:00.000Z'),
    triggerEventId: 'evt-risk-2',
    currentCapitalUsd: 1000,
  });
  assert.ok(signal);
  assert.equal(signal?.quantity, 1);  // falls back to positionSize=1
});

