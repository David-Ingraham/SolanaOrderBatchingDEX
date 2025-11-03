# Batch Auction Testing Framework

Comprehensive testing suite to compare batch auction execution vs. direct Raydium trading.

## Structure

```
testing/
├── setup-devnet.ts           # One-time setup
├── strategies/               # 5 trading strategies
│   ├── mean-reversion.ts
│   ├── momentum.ts
│   ├── fixed-interval.ts
│   ├── breakout.ts
│   └── contrarian.ts
├── bots/                     # Bot implementations
│   ├── bot-raw.ts           # Raydium direct trader
│   └── bot-batched.ts       # Batch auction trader
├── run-test.ts              # Single test executor
├── run-all-tests.ts         # Master test runner (50 runs)
├── analyze-results.ts       # Statistical analysis
└── results/                 # CSV output directory
```

## Setup Instructions

### 1. Initial Setup (One-Time)

```bash
# Run devnet setup
npm run setup:devnet
```

This creates:
- 4 SPL tokens (devUSDC, devSOL, devRAY, devBONK)
- 15 bot wallets with starting capital
- Saves config to `config.json`

### 2. Create Raydium Pools

**Manual step required:**

Go to https://raydium.io (switch to devnet) and create 3 pools:

**Pool 1: SOL/USDC**
- Add 1,000,000 SOL
- Add 200,000,000 USDC
- Initial price: 1 SOL = 200 USDC

**Pool 2: RAY/USDC**
- Add 10,000,000 RAY
- Add 20,000,000 USDC
- Initial price: 1 RAY = 2 USDC

**Pool 3: BONK/SOL**
- Add 1,000,000,000 BONK
- Add 5,000 SOL
- Initial price: 200,000 BONK = 1 SOL

After creating, update `config.json` with pool addresses.

### 3. Deploy Batch Auction Program

```bash
# Deploy to devnet
anchor deploy --provider.cluster devnet

# Update config.json with program ID
```

## Running Tests

### Run All Tests (50 runs, ~50 hours)

```bash
npm run test:all
```

This executes:
- 5 strategies × 5 repetitions = 25 run-pairs
- Each run-pair = RAW group (30 min) + BATCHED group (30 min)
- Alternates execution order to control for bias

### Run Single Test

```bash
npm run test:single -- --strategy mean-reversion --run 1
```

### Analyze Results

```bash
npm run analyze:results
```

Generates:
- Comprehensive statistical analysis
- Per-strategy comparison
- Overall performance metrics
- Saves to `results/FINAL_REPORT.txt`

## Test Configuration

### Bot Assignment
- Bots 1-5: Trade SOL/USDC
- Bots 6-10: Trade RAY/USDC
- Bots 11-15: Trade BONK/SOL

### Strategies

**1. Mean Reversion** - Buy dips, sell rips
- MA window: 10 periods
- Threshold: ±5%
- Position size: 10%

**2. Momentum** - Follow trends
- Lookback: 10 periods
- Threshold: ±3%
- Position size: 15%

**3. Fixed Interval** - Regular trades
- Interval: 2 minutes
- Alternating buy/sell
- Position size: 20%

**4. Breakout** - Trade range breaks
- Window: 20 periods
- Threshold: ±1%
- Position size: 25%

**5. Contrarian** - Fade sharp moves
- Lookback: 3 periods
- Threshold: ±7%
- Position size: 30%

## Expected Outcomes

### What This Tests
✅ Trade aggregation benefit
✅ Internal order matching
✅ Uniform price fairness
✅ System reliability

### What This Does NOT Test
❌ Real MEV attacks (no adversaries on devnet)
❌ Mainnet conditions
❌ Production-level stress

## Results Format

### CSV Output
Each test generates 2 CSV files:
- `{strategy}_run{N}_RAW.csv`
- `{strategy}_run{N}_BATCHED.csv`

### Metrics Collected
- Bot ID, group, strategy, run number
- Trade details (amount, direction, timestamp)
- Pricing (expected, execution, slippage)
- Gas fees, batch IDs (for BATCHED)

## Troubleshooting

### Connectivity Issues
If devnet connection fails:
```bash
# Test connectivity
curl -X POST https://api.devnet.solana.com \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}'
```

### Pool Liquidity Issues
If pools run dry during testing:
```bash
# Re-run setup to restore liquidity
npm run restore:liquidity
```

### Bot Failures
Check logs in `results/{strategy}_run{N}_errors.log`

## Development

### Adding New Strategy
1. Create `strategies/new-strategy.ts`
2. Export `shouldTrade()` function
3. Add to `STRATEGIES` in `run-test.ts`

### Modifying Test Duration
Edit `run-test.ts`:
```typescript
const TEST_DURATION_MS = 30 * 60 * 1000; // 30 minutes
```

### Adjusting Batch Window
Edit your `lib.rs`:
```rust
pub const BATCH_WINDOW_SLOTS: u64 = 15; // ~6 seconds
```

## Contact

For issues or questions about the testing framework, check the main project documentation.

