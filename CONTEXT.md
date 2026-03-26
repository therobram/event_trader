# CONTEXT.md

## 1) Vision and Current Scope
`EventTrader` is a local-first, event-driven microservice project for crypto trading automation. It ingests real-time token prices and triggers trade actions using deterministic business rules (entry move %, take profit %, stop loss %, cooldown).

The current implementation prioritizes:
- Horizontal scalability by stateless workers + shared Redis state.
- Safety via idempotency + distributed locks.
- Decoupling via Redis Pub/Sub Event Bus.
- Future-ready adapter for Solana execution.
- Configurable multi-token + multi-position control through env allow-lists and limits.
- Current optimization focus on BTC-first reproducibility before enabling multi-token deployment again.

## 2) Architecture Overview
Flow:
`WebSocket source -> price-service -> Redis Event Bus -> workers`

Main boundaries:
- `src/domain`: pure business model, entities, contracts, policy.
- `src/application`: use cases orchestrating domain rules and ports.
- `src/infrastructure`: adapters for Redis, WebSocket, Solana scaffold, env config.
- `src/workers`: independently deployable processes.
- `src/scripts`: local simulator and integration test publisher.
- `src/domain/services/backtest-engine.ts`: deterministic replay engine for strategy validation.

## 3) Event Flow
1. `price-service` receives market tick from WebSocket adapter and publishes `MarketPriceTick`.
2. `trading-worker` consumes `MarketPriceTick` and evaluates entry/exit decisions.
3. When strategy condition is met, `trading-worker` emits `TradeSignal`.
4. `trading-worker` consumes `TradeSignal`, executes simulated swap, persists position state, sets cooldown on sell, and publishes `TradeExecuted`.
5. `alert-worker` consumes `TradeExecuted` and outputs user-facing alert log lines.
6. `analytics-worker` consumes ticks and executions, updating Redis counters/hashes.

No polling loops are used for trading decisions. Every action is event-triggered.

## 4) State Store Design (Redis)
Redis keys:
- `position:<id>` -> position document.
- `positions:open:<token>` -> set of open position IDs.
- `price:last:<token>` -> last seen price.
- `cooldown:<token>` -> unix ms until next allowed entry.
- `idempotency:<scope>:<eventId>` -> dedupe markers.
- `lock:price:<token>` and `lock:execution:<token>` -> distributed locks.
- `analytics:*` hashes -> operational metrics.

This layout supports multi-position and multi-token from the first version.

Runtime controls:
- `TRADE_TOKENS` restricts which tokens are processed by `trading-worker`.
- `MAX_OPEN_POSITIONS_PER_TOKEN` limits simultaneous open positions by token.
- `MAX_DAILY_LOSS_USD` blocks new entries after daily realized loss breach.
- `MAX_CONCURRENT_EXPOSURE_USD` caps concurrent open notional exposure.
- `CIRCUIT_BREAKER_MINUTES` applies lockout after risk breach.
- `SIMULATOR_TOKENS` and `SIMULATOR_VOLATILITY_PCT` tune local stress tests.

Backtesting workflow:
- Generate 6-month synthetic hourly dataset with `src/scripts/generate-6m-data.ts`.
- Replay data with `src/scripts/backtest.ts` including fees/slippage assumptions.
- Evaluate strategy via net PnL, win rate, expectancy, and max drawdown.
- Use `src/scripts/optimize-btc.ts` as the primary walk-forward optimizer while the system is in BTC-only hardening mode.

## 5) Locking and Idempotency Strategy
- Before processing a market tick or trade signal, workers check idempotency scope + event ID.
- Token-scoped lock prevents concurrent duplicate processing across replicas.
- Locks use Redis `SET NX PX` and Lua compare-and-delete release.
- Idempotency keys have TTL for memory control.

## 6) Worker Scalability Notes
- `price-service`: can run N instances if upstream allows fanout or each instance has a dedicated stream.
- `trading-worker`: horizontally scalable; lock scope ensures one effective executor per token/event.
- `alert-worker`: can scale with consumer groups if replacing Pub/Sub with stream/queue semantics.
- `analytics-worker`: write contention remains low due to simple atomic hash operations.

## 7) Cloud Migration Path
Minimal changes needed for Cloud Run / container platforms:
- Keep container image as-is; each worker is an independent command.
- Replace Redis endpoint with managed Redis URL.
- Inject secrets via secret manager and env vars.
- For durable/event replay guarantees, migrate Event Bus from Pub/Sub to Redis Streams, Kafka, or cloud-native queues.

## 8) Current Technical Debt / Future Enhancements
- **v0.9.0 ACTIVE CONFIG** (cross-validated 4 horizontes):
  - `MACRO_DAILY_EMA_FILTER_ENABLED=true` + `MACRO_DAILY_EMA_PERIOD=100` — EMA de 100 días sobre cierres diarios; bloquea longs cuando precio < EMA macro. Reduce pérdidas en 2y de −7.10 a −3.88 (+3.22 USD). En bull: cero impacto.
- **v0.8.0** `RSI_OVERBOUGHT_THRESHOLD=65`, `MAX_POSITION_AGE_TICKS=48` — activos, incluso con v0.9
- **v0.8.0 ACTIVE CONFIG** (cross-validated 5 horizons, gana en todos):
  - `RSI_OVERBOUGHT_THRESHOLD=65` — bloquea entradas cuando RSI > 65 (Wilder's, 14 períodos); reduce pérdidas en bear/lateral significativamente
  - `MAX_POSITION_AGE_TICKS=48` — cierra posiciones zombie tras 48 ticks sin salida; mejora 6m +0.23 USD
  - `TAKE_PROFIT_ATR_MULTIPLIER=0` — TP fijo desactivado; el trailing a 2.8×ATR domina y cortar ganadores prematuramente degrada resultados
  - `ATR_TRAILING_MULTIPLIER=2.8`, `ENTRY_MOVE_PCT=0.45`, `MIN_VOLATILITY_PCT=0.8`, `STOP_LOSS_PCT=0.5`
- BTC walk-forward promotion COMPLETED (v0.5.0): promoted params active in `.env` and `.env.btc-baseline`.
- Benchmark alignment for altcoins remains `false` by default. Retest when SOL/BONK trading is re-enabled; 3m/6m bull performance gets hurt by alignment while 1y slightly improves.
- AI decision advisor (`AI_DECISION_ENABLED=false`): deferred — requires Google Cloud billing activation. Adapter is production-ready; re-enable via `.env` once offline validation is reproducible.
- Altcoin re-introduction: add `SOLUSDT,BONKUSDT` to `TRADE_TOKENS` only after BTC-only baseline is break-even or better on 1y+ horizons.
- Real Solana integration for live swaps (Jupiter/Raydium routing, signing, retries, confirmations).
- Add event schema validation and dead-letter strategy.
- Expand CI to run integration tests with ephemeral Redis container.
