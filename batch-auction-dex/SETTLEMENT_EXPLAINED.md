# Settlement Logic Explained

## What I Just Built

Two new instructions that handle batch settlement and token distribution:

## 1. settle_batch() - Calculate Price and Execute Batch

**Lines 114-192**

This is called AFTER the 10-second batch window closes. Anyone can call it.

### Step 1: Verify Batch is Ready (Lines 120-137)

```rust
// Check batch hasn't been settled already
require!(batch.status == Open || Closed);

// Check 10 seconds have passed
require!(current_slot >= batch.end_slot);

// Close the batch if still marked as Open
if batch.status == Open {
    batch.status = Closed;
}
```

**Like:** Making sure the shopping cart time window has expired and hasn't been checked out yet.

### Step 2: Calculate Clearing Price (Lines 141-172)

This is the KEY MEV-protection logic!

```rust
// Get totals from batch
let quote_offered = batch.total_buy_quote;  // How much USDC buyers offering
let base_offered = batch.total_sell_base;   // How much SOL sellers offering

// Simple clearing price formula
clearing_price = quote_offered / base_offered

// Example:
// Buyers offer: 20,000 USDC for SOL
// Sellers offer: 100 SOL
// Clearing price = 20,000 / 100 = 200 USDC per SOL
```

**Everyone gets this SAME price** - that's the whole point!

#### Example Calculation

```
Batch has 5 orders:
├─ Alice: Buy SOL with 10,000 USDC
├─ Bob: Buy SOL with 5,000 USDC
├─ Carol: Sell 50 SOL
├─ Dave: Buy SOL with 8,000 USDC
└─ Eve: Sell 30 SOL

Totals:
├─ Total buy quote: 10,000 + 5,000 + 8,000 = 23,000 USDC
└─ Total sell base: 50 + 30 = 80 SOL

Clearing price:
└─ 23,000 USDC / 80 SOL = 287.5 USDC per SOL

Result:
├─ Alice gets: 10,000 / 287.5 = 34.78 SOL
├─ Bob gets: 5,000 / 287.5 = 17.39 SOL
├─ Carol gets: 50 * 287.5 = 14,375 USDC
├─ Dave gets: 8,000 / 287.5 = 27.83 SOL
└─ Eve gets: 30 * 287.5 = 8,625 USDC

Everyone paid/received the SAME price!
```

### Step 3: Raydium Integration (Lines 175-183)

```rust
// TODO: This is where we'll call Raydium on devnet
msg!("TODO: Execute swap on Raydium");

// What will happen here later:
// 1. Calculate net order: 80 SOL sell vs 80 SOL worth of buys
// 2. If net buyers > sellers, route net to Raydium to buy more SOL
// 3. If net sellers > buyers, route net to Raydium to sell excess SOL
// 4. Use those tokens for distribution
```

**For now on localnet:** We skip this since Raydium isn't on localhost.

### Step 4: Mark as Executed (Lines 185-190)

```rust
batch.status = Executed;
msg!("Batch settled at price {}", clearing_price);
```

## 2. claim_order() - Users Get Their Tokens

**Lines 194-255**

After settlement, each user calls this to claim their tokens.

### Step 1: Verify Batch is Executed (Lines 202-207)

```rust
require!(batch.status == Executed);
```

**Like:** Can't pick up your order until it's ready.

### Step 2: Prevent Double-Claiming (Lines 209-214)

```rust
require!(!order.executed);
```

**Like:** Can't claim the same order twice.

### Step 3: Calculate User's Share (Lines 216-232)

```rust
if user_is_buyer {
    // User deposited quote (USDC), gets base (SOL)
    amount_received = amount_deposited / clearing_price
    
    // Example: Alice deposited 10,000 USDC
    // Clearing price: 287.5 USDC per SOL
    // Alice receives: 10,000 / 287.5 = 34.78 SOL
    
} else {
    // User deposited base (SOL), gets quote (USDC)
    amount_received = amount_deposited * clearing_price
    
    // Example: Carol deposited 50 SOL
    // Clearing price: 287.5 USDC per SOL
    // Carol receives: 50 * 287.5 = 14,375 USDC
}
```

### Step 4: Slippage Protection (Lines 234-239)

```rust
require!(amount_received >= order.min_amount_out);

// If Alice specified: "I want at least 30 SOL"
// And she's getting 34.78 SOL
// ✓ Passes check

// If she's only getting 25 SOL
// ✗ Fails, transaction reverts
```

**This protects users from bad prices!**

### Step 5: Mark as Claimed (Lines 241-253)

```rust
order.amount_received = amount_to_receive;
order.executed = true;
```

In production, we'd also transfer the tokens here. For localnet testing, we just record the amount.

## Complete Flow Example

```
Timeline:

T=0s: initialize_batch(SOL/USDC)
      └─ Batch #0 opens

T=1s: Alice.submit_order(10,000 USDC to buy SOL, min 30 SOL)
      ├─ 10,000 USDC → escrow
      └─ total_buy_quote += 10,000

T=3s: Bob.submit_order(5,000 USDC to buy SOL, min 15 SOL)
      ├─ 5,000 USDC → escrow
      └─ total_buy_quote += 5,000

T=5s: Carol.submit_order(50 SOL to sell, min 12,000 USDC)
      ├─ 50 SOL → escrow
      └─ total_sell_base += 50

T=10s: Batch window closes
       └─ status: Open → Closed

T=11s: Anyone calls: settle_batch()
       ├─ Calculates: clearing_price = 15,000 / 50 = 300 USDC per SOL
       ├─ TODO: Route to Raydium (skipped on localnet)
       └─ status: Closed → Executed

T=12s: Alice calls: claim_order()
       ├─ Calculates: 10,000 / 300 = 33.33 SOL
       ├─ Checks: 33.33 >= 30 (min) ✓
       └─ Alice gets 33.33 SOL

T=13s: Bob calls: claim_order()
       ├─ Calculates: 5,000 / 300 = 16.67 SOL
       ├─ Checks: 16.67 >= 15 (min) ✓
       └─ Bob gets 16.67 SOL

T=14s: Carol calls: claim_order()
       ├─ Calculates: 50 * 300 = 15,000 USDC
       ├─ Checks: 15,000 >= 12,000 (min) ✓
       └─ Carol gets 15,000 USDC

Everyone got the SAME PRICE: 300 USDC per SOL!
```

## Why This Prevents MEV

### Without Batch Auction (Normal AMM)
```
Alice buys → price $200 → $205
Bot frontruns → price $205 → $210
Alice executes at $210 (bad!)
Bot backruns → price $210 → $206
Bot profits $6 per token
```

### With Batch Auction (Your System)
```
All orders collected for 10 seconds
Bot can't see final price until too late
Everyone executes at SAME price
No intra-batch sandwiching possible!
```

## What's Still TODO

**For Devnet (Later):**
1. Add Raydium CPI call in `settle_batch()`
2. Actually transfer tokens in `claim_order()`
3. Handle net buying/selling scenarios
4. Add batch rotation (start batch #1 after #0 settles)

**For Localnet (Now):**
Everything else works! We can test:
- Order submission
- Batch timing
- Price calculation
- Claim logic

The core batch auction logic is complete!

## Key Takeaways

1. **Clearing price** = single price all users get
2. **settle_batch()** = calculate price, mark as executed
3. **claim_order()** = users collect tokens at clearing price
4. **Slippage protection** = users set minimum they'll accept
5. **MEV protection** = uniform pricing prevents sandwich attacks

This is the heart of your MEV-resistant DEX!

