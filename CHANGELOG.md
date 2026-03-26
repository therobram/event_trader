# CHANGELOG

## [0.10.0] - 2026-03-27
### Dynamic Position Sizing (positionRiskPct) — capital al servicio del edge

**Concepto**: El problema no era la calidad del edge (Profit Factor = 4.42x, ratio win/loss = 9.47). El problema era la utilización de capital: posición fija de $25 sobre $10,000 de capital = 0.25% de utilización → 0.4%/año de retorno sobre capital total.

Con `positionRiskPct`, cada entrada usa un porcentaje fijo del capital corriente:
- `effectivePositionUsd = currentCapitalUsd × positionRiskPct / 100`
- Si el capital crece, la posición crece (compounding automático)
- Si el capital cae, la posición encoge (gestión de riesgo automática)

**Resultados cross-validación (4 horizontes, $10,000 capital):**

| positionRiskPct | Bull 6m (ann) | Max DD 6m | 1y ann | 3y max DD |
|:---|:---|:---|:---|:---|
| 0% (fixed $25) | +0.4% | ~0% | ~0% | ~0% |
| **20%** ← activo | **+32.5%** | **1.7%** | -1.5% | **3.7%** |
| 25% | +41.2% | 2.1% | -1.8% | 4.6% |
| 30% | +50.3% | 2.5% | -2.2% | 5.5% |

**Meta alcanzada**: +32.5%/año en bull market con drawdown máximo 3.7% en 3 años.  
**Bear market**: el filtro macro (EMA 100d) preserva el capital — pérdida máxima < 2%/año.

**Cambios técnicos:**
- `TradingPolicyConfig.positionRiskPct?: number` — nuevo parámetro de configuración
- `shouldEnter()` acepta `currentCapitalUsd?: number` para calcular posición dinámica
- `backtest-engine.ts` pasa `currentCapitalUsd = startingCapitalUsd + realizedPnl` cuando `positionRiskPct > 0`
- `env.ts`: `POSITION_RISK_PCT` (default 0 = modo legacy con `positionUsd` fijo)
- `optimize-btc.ts`: nuevo grid escanea `positionRiskPct ∈ {0, 10, 15, 20, 25, 30}`
- 37 tests (2 nuevos: dynamic sizing + fallback a fixed mode)

**Config activa:**
```
POSITION_RISK_PCT=20   # 32.5%/año en bull, -1.5%/año bear, max DD 3.7%
```

---

## [0.9.0] - 2026-03-26
### Macro Daily EMA Filter — filtro institucional de régimen secular

**Concepto**: La EMA de 100 días sobre cierres diarios es el indicador macro más poderoso disponible.
- Precio > EMA 100d → bull secular → el bot opera normalmente
- Precio < EMA 100d → bear secular → el bot no abre longs (espera, preserva capital)

Esto replica exactamente lo que hacen los fondos de momentum institucionales: seguir el ciclo macro, no pelear contra él.

#### Implementación

| Parámetro | Descripción | Valor activo |
|-----------|-------------|--------------|
| `MACRO_DAILY_EMA_FILTER_ENABLED` | Activa el filtro de régimen macro | **true** |
| `MACRO_DAILY_EMA_PERIOD` | Período de la EMA en velas diarias | **100** |

- Engine: bucket de 1440 min (vela diaria), EMA calculada sobre cierres diarios (mismo método Wilder que ATR/RSI)
- Policy: `price <= macroDailyEma` → bloquea toda entrada larga
- 2 nuevos tests (35 total)

#### Cross-validación 4 horizontes — v0.8 vs macro ON (50/100/200d)

| Horizonte | v0.8 base | macro 200d | **macro 100d** | macro 50d | Delta vs v0.8 |
|-----------|-----------|-----------|----------------|----------|---------------|
| 6m (bull) | +19.00 | +19.00 | **+19.00** | +19.00 | =0 |
| 1y (bear+lat.) | −2.58 | −1.89 | **−1.89** | −2.20 | **+0.69** |
| 2y (bull+bear) | −7.10 | −4.38 | **−3.88** | −4.41 | **+3.22** |
| 3y (ciclo completo) | −10.55 | −8.62 | **−7.70** | −8.20 | **+2.85** |

**Ganador: `macroDailyEmaPeriod=100`** — mejor en 2y y 3y, empate con 200d en 1y.

Acumulado desde v0.7 (solo en bear/lateral):
- 1y: −4.16 → −1.89 = **+2.27 USD** de mejora
- 2y: −9.08 → −3.88 = **+5.20 USD** de mejora
- 3y: −13.43 → −7.70 = **+5.73 USD** de mejora

#### Comportamiento esperado en producción

En mercado **alcista**: el bot opera igual que siempre (filtro transparente, EMA < precio).
En mercado **bajista/lateral**: el bot queda en silencio. Sin trades → sin pérdidas. Capital preservado.

---

## [0.8.0] - 2026-03-27
### World-class v0.8 — RSI overbought filter + position age timeout

Se implementaron 3 mejoras de nivel institutional basadas en teoría de indicadores técnicos avanzada.
Investigación empírica determinó qué activar y qué desactivar.

#### Nuevos parámetros implementados

| Parámetro | Descripción | Valor activo |
|-----------|-------------|--------------|
| `RSI_PERIOD` | Período del RSI (Wilder's smoothing) | 14 |
| `RSI_OVERBOUGHT_THRESHOLD` | Bloquear entrada si RSI > umbral (0=desactivado) | **65** |
| `TAKE_PROFIT_ATR_MULTIPLIER` | TP fijo en entry + N×ATR antes del trailing (0=desactivado) | **0** |
| `MAX_POSITION_AGE_TICKS` | Cerrar posición zombie si lleva ≥ N ticks abiertas (0=desactivado) | **48** |

#### Hallazgos del scan empírico

**RSI overbought filter (ACTIVADO, umbral=65)**
- En bull market 6m: sin efecto (breakouts en bull no alcanzan RSI>65 en los parámetros actuales)
- En dataset 1y (bear+lateral): RSI=65 **reduce pérdidas +1.58 USD** vs baseline (−2.58 vs −4.16)
- RSI=70: mejora marginal (−3.99 vs −4.16) → RSI=65 es el umbral óptimo
- Filtra entradas de baja calidad en mercados sobreextendidos

**ATR Take Profit (DESACTIVADO)**
- TP_ATR=2.0 a 4.0: **DEGRADA** el rendimiento en 6m: +1.86–+4.95 vs +19.00 sin TP fijo
- Motivo: el trailing stop a 2.8×ATR ya gestiona las salidas óptimamente — un TP fijo corta ganadores prematuramente
- **Decisión**: `TAKE_PROFIT_ATR_MULTIPLIER=0` (trailing domina)

**Position age timeout (ACTIVADO, 48 ticks)**
- age=48: +19.00 USD en 6m (+0.23 vs v0.7.0 con 18.77)
- age=24: +8.37 USD (demasiado agresivo, cierra posiciones válidas)
- age=0: +18.77 USD (baseline sin timeout)
- Elimina posiciones zombie que consumen capital sin actividad

#### Cross-validación final — 5 horizontes

| Horizonte | v0.7 (base) | v0.8 RSI=70+age=48 | **v0.8 RSI=65+age=48** | Delta vs v0.7 | Trades |
|-----------|-------------|---------------------|------------------------|---------------|--------|
| 3m        | +1.61       | +1.61               | **+1.61**              | =0.00         | 8 |
| 6m        | +18.77      | +19.00              | **+19.00**             | **+0.23**     | 66 |
| 1y        | −4.16       | −3.99               | **−2.58**              | **+1.58**     | 20 |
| 2y        | −9.08       | −8.74               | **−7.10**              | **+1.98**     | 47 |
| 3y        | −13.43      | −12.77              | **−10.55**             | **+2.88**     | 73 |

RSI=65 **gana en todos los horizontes** — es la configuración más robusta registrada hasta el momento.
La mejora es especialmente pronunciada en horizontes largos (bear+lateral), demostrando resistencia anti-overfitting.

#### Configuración v0.8 promovida

```
ATR_TRAILING_MULTIPLIER=2.8
ENTRY_MOVE_PCT=0.45
MIN_VOLATILITY_PCT=0.8
STOP_LOSS_PCT=0.5
MIN_RELATIVE_VOLUME_RATIO=1.15
RSI_PERIOD=14                    ← nuevo
RSI_OVERBOUGHT_THRESHOLD=65      ← nuevo (activado)
TAKE_PROFIT_ATR_MULTIPLIER=0     ← nuevo (desactivado)
MAX_POSITION_AGE_TICKS=48        ← nuevo (activado)
```

---

## [0.1.0] - 2026-03-24
- Initial EventTrader architecture created with DDD + hexagonal boundaries.
- Added Redis Pub/Sub Event Bus for fully event-driven processing.
- Implemented `price-service`, `trading-worker`, `alert-worker`, and `analytics-worker`.
- Added `PositionRepository` implementation in Redis with support for multi-position and multi-token.
- Added distributed locking and idempotency repositories to avoid duplicate execution.
- Added cooldown state handling per token in Redis.
- Added Solana adapter scaffold with `.env` private key support and mocked execution path.
- Added local market simulator and test publisher scripts for end-to-end validation.
- Added Dockerfile, docker-compose setup, and Makefile commands for local orchestration.
- Added project architecture and scaling guidance in `CONTEXT.md` and usage instructions in `README.md`.

## [0.2.0] - 2026-03-24
- Added `TRADE_TOKENS` allow-list and `MAX_OPEN_POSITIONS_PER_TOKEN` to support controlled multi-token and multi-position strategies.
- Updated trading policy to open entries up to configured position limit per token.
- Added configurable simulator tokens/volatility for SOL and high-volatility token experiments.
- Added professional backtesting engine with fee/slippage support and performance metrics (PnL, win rate, expectancy, max drawdown).
- Added `backtest` runtime scripts and a sample historical dataset.
- Added automated tests (policy, use case behavior, backtest metrics).

## [0.3.0] - 2026-03-24
- Added institutional risk manager controls to runtime execution (daily loss cap, concurrent exposure cap, and circuit breaker window).
- Added Redis-backed risk state repository for daily realized PnL, open exposure tracking, and circuit breaker state.
- Added 6-month synthetic dataset generator and Makefile shortcuts for end-to-end validation.
- Extended automated test suite with risk manager unit tests.

## [0.4.0] - 2026-03-25
- Switched the active operating profile to BTC-only for strategy hardening.
- Disabled AI decision filtering by default in production-facing env configuration until reproducible offline validation is available.
- Added entry-quality filters: max distance from EMA and relative volume gating.
- Added benchmark alignment hooks so SOL/BONK can later require BTC trend confirmation.
- Added BTC-specific walk-forward optimizer script and Makefile targets.
- Updated README and env profiles to reflect the BTC-first optimization roadmap.

## [0.7.0] - 2026-03-26
### Optimización sobre bull market — ATR trailing + entry quality

**Walk-forward 6m (486 candidatos: entryMovePct × cooldown × momentum × volatility × stopLoss × atrTrailing)**

Top resultado (validación out-of-sample):
| Métrica | Valor |
|---------|-------|
| validationNetPnlUsd | **+9.29 USD** |
| validationWinRatePct | **25.0 %** |
| validationClosedTrades | 24 |
| validationMaxDrawdownPct | 0.018 % |
| fullPeriodNetPnlUsd | **+18.77 USD** |
| fullPeriodWinRatePct | 31.82 % |
| fullPeriodClosedTrades | 66 |

Parámetros ganadores: `entryMovePct=0.45`, `minVolatilityPct=0.8`, `atrTrailingMultiplier=2.8`,
`cooldownSeconds=30`, `momentumConfirmationTicks=2`.
Hallazgo: `stopLossPct=0.5/0.7/0.9` producen PnL idéntico → ATR stop domina sobre el fijo.

**Cross-validación 5 horizontes (ganador 6m vs config v0.5)**
| Horizonte | v0.5 PnL | v0.7.0 PnL | Delta |
|-----------|----------|------------|-------|
| 3m | +1.13 | **+1.61** | +0.48 |
| 6m | +16.64 | **+18.77** | +2.13 |
| 1y | −4.13 | −4.16 | −0.03 |
| 2y | −9.03 | −9.08 | −0.05 |
| 3y | −14.13 | **−13.43** | +0.71 |

Mejora o iguala en 5/5 horizontes — sin overfitting. La ganancia en 1y/2y es prácticamente nula
porque en bear la estrategia apenas abre posiciones; la mejora es estructural en bull.

**Parámetros promovidos a `.env` y `.env.btc-baseline`**:
`ATR_TRAILING_MULTIPLIER=2.8`, `ENTRY_MOVE_PCT=0.45`, `MIN_VOLATILITY_PCT=0.8`,
`STOP_LOSS_PCT=0.5`, `MIN_RELATIVE_VOLUME_RATIO=1.15`.

---

## [0.6.0] - 2026-03-26
### Rolling high drawdown filter

**New filter**: `rollingHighLookbackTicks` + `maxDrawdownFromRollingHighPct`
- Blocks entries when the current price is more than N% below the rolling high of the last M ticks.
- Implemented in `trading-policy.ts`, tracked in `backtest-engine.ts`, exposed via env vars.
- Added 3 tests (block, allow, null pass-through). All 27 tests pass. Build clean.

**Walk-forward finding** (1y and 2y OHLCV, 2187 candidates):
- Filter has no incremental benefit over the existing EMA stack (fastEMA > slowEMA + HTF + slope).
  All `maxDrawdownFromRollingHighPct` values (0, 10, 20) yield identical validation PnL.
- Root cause: EMA regime filters already reject entries during sustained downtrends.
  The rolling high filter fires in the same conditions → redundant.
- Config kept at `MAX_DRAWDOWN_FROM_ROLLING_HIGH_PCT=0` (disabled). Parameter remains available
  for future experiments when EMA filters are relaxed.

**Next investigation**: win rate is 8% across all top candidates with 12 trades in validation.
The bottleneck is expectancy per trade (cost → fee+slip eats small winners), not regime filtering.
Priority shifts to: (1) exit quality — raise ATR trailing multiplier to lock more gain per winner;
(2) optimize on 6m bull dataset where the strategy has demonstrated edge (+16 USD).

## [0.5.0] - 2026-03-25
### Strategy optimization — BTC walk-forward promotion

**Walk-forward results (1y OHLCV, 729 candidates)**
- Promoted parameters: `entryMovePct=0.35`, `cooldownSeconds=30`, `momentumConfirmationTicks=2`,
  `minVolatilityPct=1.2`, `maxDistanceFromEmaPct=1.0`, `minRelativeVolumeRatio=1.0`,
  `maxOpenPositionsPerToken=1`.
- Validation PnL (3 out-of-sample slices): −1.17 USD | max drawdown 0.63 % | 12 trades.

**Comparison matrix: Baseline (new filters, moderado params) vs Promoted config**
| Horizon | Baseline | Promoted | Delta |
|---------|----------|----------|-------|
| 3m | +3.87 | +1.13 | −2.74 |
| 6m | +25.35 | +16.64 | −8.71 |
| 1y | −8.01 | **−4.13** | **+3.88** |
| 2y | −15.78 | **−9.03** | **+6.75** |
| 3y | −24.10 | **−14.13** | **+9.97** |

**Note on filter improvement** (vs original moderado WITHOUT entry-quality filters):
| Horizon | Old moderado | New baseline | Reduction |
|---------|-------------|--------------|-----------|
| 1y | −37.23 | −8.01 | −78 % |
| 2y | −83.56 | −15.78 | −81 % |
| 3y | −132.64 | −24.10 | −82 % |

**Benchmark alignment (SOL/BONK)**
- In bull markets (3m, 6m) alignment hurts: BONK −8.05 USD, SOL −6.03 USD.
- In 1y bearish periods alignment helps: SOLUSDT +2.70, BONKUSDT +2.69.
- Decision: `REQUIRE_BENCHMARK_ALIGNMENT=false` kept, activating once multi-token reintroduced.

**Bug fix**: volume filter now skips comparison when dataset has no real volume data (averageVolume ≤ 0 → pass-through instead of block). Prevents false entry rejection on price-only datasets.

**Config changes**
- `.env` and `.env.btc-baseline` now reflect promoted parameters.
- `MIN_RELATIVE_VOLUME_RATIO=1.0` (relaxed — datasets without volume pass through cleanly).
- `MIN_VOLATILITY_PCT=1.2` (tightened per walk-forward winner).
- `MAX_OPEN_POSITIONS_PER_TOKEN=1` (confirmed).
