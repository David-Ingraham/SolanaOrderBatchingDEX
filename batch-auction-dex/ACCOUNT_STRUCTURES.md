# Account Structures Explained

## Overview
We've created the data structures that will store all information for the batch auction system.

## Constants

```rust
BATCH_WINDOW_SLOTS: u64 = 25  // ~10 seconds (Solana produces ~400ms per slot)
MAX_ORDERS_PER_BATCH: usize = 100  // Maximum orders per batch
```

## 1. BatchState Account

**Purpose:** Tracks the current batch and aggregates all order information.

**Key Fields:**
- `batch_id`: Which batch is this? (e.g., batch #1, #2, #3...)
- `start_slot` / `end_slot`: When batch opens/closes (in Solana slots)
- `order_count`: How many orders are in this batch
- `total_buy_base` / `total_buy_quote`: Aggregate buy demand
- `total_sell_base` / `total_sell_quote`: Aggregate sell supply
- `status`: Open, Closed, Executed, or Cancelled
- `clearing_price`: Final uniform price (calculated at settlement)
- `base_mint` / `quote_mint`: Which token pair (e.g., SOL/USDC)

**How it works:**
```
Batch #42:
├─ Start slot: 1000
├─ End slot: 1025 (1000 + 25 slots)
├─ Order count: 5
├─ Total buy: 100 SOL for 20,000 USDC
├─ Total sell: 30 SOL for 6,000 USDC
├─ Net demand: 70 SOL
└─ Status: Open → Closed → Executed
```

## 2. Order Account

**Purpose:** Stores each individual user's order.

**Key Fields:**
- `user`: Who placed this order
- `batch_id`: Which batch it belongs to
- `is_buy`: Buy (true) or Sell (false)
- `amount_in`: How much input token user is depositing
- `min_amount_out`: Minimum output user will accept (slippage protection)
- `token_in` / `token_out`: Which tokens
- `executed`: Has this been settled?
- `amount_received`: What user got after execution
- `escrow_account`: Where user's tokens are held during batch

**Example Order:**
```
Alice's Order:
├─ User: Alice's wallet address
├─ Batch ID: 42
├─ Is buy: true
├─ Amount in: 10,000 USDC
├─ Min amount out: 48 SOL (expects ~50 SOL)
├─ Token in: USDC
├─ Token out: SOL
├─ Executed: false (will become true after settlement)
└─ Escrow: Token account holding Alice's 10,000 USDC
```

## 3. BatchStatus Enum

Tracks the lifecycle of a batch:

```
Open → Closed → Executed
  ↓               ↓
Cancelled    Cancelled
```

- **Open**: Accepting new orders
- **Closed**: Batch window ended, no more orders, awaiting settlement
- **Executed**: Settled on Raydium, tokens distributed
- **Cancelled**: Emergency stop (if needed)

## 4. Space Calculations

These `LEN` constants tell Solana how much storage space to allocate:
- `BatchState::LEN`: ~185 bytes
- `Order::LEN`: ~181 bytes

**Why this matters:** Users pay rent for storage. We calculate exact size needed.

## How Accounts Are Stored

**Using PDAs (Program Derived Addresses):**

```
BatchState PDA:
├─ Seeds: ["batch", batch_id_bytes]
└─ One BatchState per batch period

Order PDA:
├─ Seeds: ["order", user_pubkey, batch_id_bytes, order_index]
└─ One Order per user per batch
```

## What's Next

With these structures in place, we can now build:
1. `submit_order` instruction - creates Order accounts
2. `settle_batch` instruction - executes batch at uniform clearing price
3. `cancel_order` instruction - lets users cancel before settlement

These account structures provide all the data storage we need for the batch auction system!

