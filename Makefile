APP_NAME=event-trader

# ──────────────────────────────────────────────────────────────────────────────
# Duration shortcuts for fetch-real-data (months)
# ──────────────────────────────────────────────────────────────────────────────
MONTHS_1Y   := 12
MONTHS_6M   := 6
MONTHS_3M   := 3
FEE_BPS     := 5
SLIPPAGE_BPS:= 3
CAPITAL     := 10000

.PHONY: up down logs build shell typecheck simulate publish test \
        backtest backtest-6m gen-6m-data \
        fetch-real fetch-real-3m fetch-real-6m fetch-real-1y \
        backtest-real backtest-real-3m backtest-real-6m \
	optimize-sol optimize-sol-1y \
	optimize-btc optimize-btc-1y \
	test-ai-advisor \
        backtest-profiles backtest-profiles-3m backtest-profiles-6m \
	set-profile-conservative set-profile-moderate set-profile-aggressive set-profile-sol-tuned

# ── Docker ───────────────────────────────────────────────────────────────────
up:
	docker compose up --build

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

# ── Build & type-check ───────────────────────────────────────────────────────
build:
	npm run build

typecheck:
	npm run typecheck

# ── Dev utilities ────────────────────────────────────────────────────────────
simulate:
	npm run dev:simulator

publish:
	npm run dev:test-publish

# ── Tests ────────────────────────────────────────────────────────────────────
test:
	npm run test

# ── Backtest with synthetic data ─────────────────────────────────────────────
backtest:
	npm run dev:backtest -- data/backtest-sample.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

gen-6m-data:
	npm run dev:generate-6m -- data/backtest-6m.csv 2025-09-24T00:00:00.000Z 2026-03-24T00:00:00.000Z 60

backtest-6m: gen-6m-data
	npm run dev:backtest -- data/backtest-6m.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

# ── Fetch REAL data from Binance ─────────────────────────────────────────────
# Dynamic: make fetch-real MONTHS=6   (default: 12 months, hourly candles)
fetch-real:
	npm run dev:fetch-real -- data/backtest-real-$(or $(MONTHS),$(MONTHS_1Y))m.csv $(or $(MONTHS),$(MONTHS_1Y)) 60

fetch-real-3m:
	npm run dev:fetch-real -- data/backtest-real-3m.csv $(MONTHS_3M) 60

fetch-real-6m:
	npm run dev:fetch-real -- data/backtest-real-6m.csv $(MONTHS_6M) 60

fetch-real-1y:
	npm run dev:fetch-real -- data/backtest-real-1y.csv $(MONTHS_1Y) 60

# ── Backtest against real data ────────────────────────────────────────────────
backtest-real: fetch-real-1y
	npm run dev:backtest -- data/backtest-real-1y.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

backtest-real-3m: fetch-real-3m
	npm run dev:backtest -- data/backtest-real-3m.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

backtest-real-6m: fetch-real-6m
	npm run dev:backtest -- data/backtest-real-6m.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

optimize-sol: fetch-real-1y
	npm run dev:optimize-sol -- data/backtest-real-1y.csv SOLUSDT $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

optimize-sol-1y:
	npm run dev:optimize-sol -- data/backtest-real-1y.csv SOLUSDT $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

optimize-btc:
	npm run dev:optimize-btc -- data/backtest-real-1y-ohlcv.csv BTCUSDT $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

optimize-btc-1y:
	npm run dev:optimize-btc -- data/backtest-real-1y-ohlcv.csv BTCUSDT $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

test-ai-advisor:
	npm run dev:test-ai-advisor -- SOLUSDT 145.25 144.10 143.80 141.20 143.40 139.70

# ── Profile comparison (runs all 3 profiles against the same dataset) ─────────
backtest-profiles: fetch-real-1y
	npm run dev:backtest-profiles -- data/backtest-real-1y.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

backtest-profiles-3m: fetch-real-3m
	npm run dev:backtest-profiles -- data/backtest-real-3m.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

backtest-profiles-6m: fetch-real-6m
	npm run dev:backtest-profiles -- data/backtest-real-6m.csv $(FEE_BPS) $(SLIPPAGE_BPS) $(CAPITAL)

# ── Switch active profile (copies profile file to .env) ──────────────────────
set-profile-conservative:
	cp .env.conservative .env
	@echo "Active profile set to: CONSERVATIVE"

set-profile-moderate:
	cp .env.moderate .env
	@echo "Active profile set to: MODERATE"

set-profile-aggressive:
	cp .env.aggressive .env
	@echo "Active profile set to: AGGRESSIVE"

set-profile-sol-tuned:
	cp .env.sol-tuned .env
	@echo "Active profile set to: SOL TUNED"
