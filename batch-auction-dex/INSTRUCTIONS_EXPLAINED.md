# Instructions Explained

## What I Just Added

Two "methods" (instructions) that let your program actually DO things:

## 1. initialize_batch() - Start a New Batch

**Lines 15-39**

**What it does:**
- Creates a new BatchState account
- Sets start/end slots (10-second window)
- Initializes all counters to 0
- Marks batch as "Open"

**Think of it like:**
```python
def initialize_batch(base_token, quote_token):
    batch = BatchState()
    batch.batch_id = 0
    batch.start_time = now
    batch.end_time = now + 10_seconds
    batch.status = "Open"
    batch.order_count = 0
    return batch
```

**Who calls this:** Admin/authority (you) - only needs to be done once per token pair

## 2. submit_order() - User Submits Order to Batch

**Lines 42-109**

**What it does:**
1. Checks batch is still open
2. Checks batch hasn't expired
3. Takes user's tokens, puts in escrow
4. Creates Order account with their details
5. Updates BatchState totals

**Think of it like:**
```python
def submit_order(user, amount, is_buy):
    # Validation
    if batch.status != "Open":
        raise Error("Batch not open")
    if current_time > batch.end_time:
        raise Error("Batch closed")
    
    # Move tokens to escrow
    transfer(user.tokens, escrow, amount)
    
    # Create order record
    order = Order()
    order.user = user
    order.amount = amount
    order.is_buy = is_buy
    
    # Update batch totals
    if is_buy:
        batch.total_buy_quote += amount
    else:
        batch.total_sell_base += amount
    
    batch.order_count += 1
```

**Who calls this:** Users who want to trade

## The Account Validation Structs

**Lines 116-178**

These are NOT methods - they're like TypeScript interfaces defining **which accounts** each instruction needs.

### InitializeBatch (Lines 118-132)
```
Needs:
├─ batch_state (will be created)
├─ authority (pays for account creation)
└─ system_program (Solana system for creating accounts)
```

### SubmitOrder (Lines 136-178)
```
Needs:
├─ batch_state (existing batch to add order to)
├─ order (will be created for this user)
├─ escrow_token_account (created to hold user's tokens)
├─ user_token_account (user's wallet token account)
├─ user (the person submitting)
├─ token_program (Solana's token program for transfers)
├─ system_program (for creating accounts)
└─ rent (for rent calculations)
```

## Key Concepts Explained

### 1. `ctx: Context<SubmitOrder>`
"Context" is Anchor's way of saying "here are all the accounts this instruction needs". The `<SubmitOrder>` tells it which validation struct to use.

### 2. `#[account(mut)]`
The `mut` means "mutable" - this account will be modified. Like a `&mut` reference in Rust or pointer in C++.

### 3. `#[account(init, payer = user, ...)]`
This creates a new account. `payer = user` means the user pays the rent (SOL) to create it.

### 4. `seeds = [b"order", user.key().as_ref(), ...]`
This creates a **PDA (Program Derived Address)** - a deterministic address based on these seeds. Like hashing these values to get a unique address.

### 5. CPI (Cross-Program Invocation)
Lines 71-78: This is calling ANOTHER program (SPL Token program) to transfer tokens. Like calling a method on another class.

### 6. Error Codes (Lines 327-346)
Custom error messages when things go wrong:
- BatchNotOpen: Can't submit to closed batch
- BatchClosed: Batch window expired
- BatchFull: Hit 100 order limit

## Flow Example

```
1. Admin calls: initialize_batch(SOL, USDC)
   → Creates batch #0, open for 10 seconds

2. Alice calls: submit_order(10000 USDC, min: 48 SOL, is_buy: true)
   → Alice's 10,000 USDC moved to escrow
   → Order #0 created
   → Batch total_buy_quote += 10,000

3. Bob calls: submit_order(50 SOL, min: 9500 USDC, is_buy: false)
   → Bob's 50 SOL moved to escrow
   → Order #1 created
   → Batch total_sell_base += 50

4. ...10 seconds pass...

5. Batch closes automatically (status changes to Closed)

6. Next step: settle_batch() instruction (we haven't built this yet)
```

## What We Still Need to Build

1. **settle_batch()** instruction
   - Calculate clearing price
   - Call Raydium (later)
   - Distribute tokens to users

2. **cancel_order()** instruction
   - Let users cancel before settlement
   - Return their escrowed tokens

3. **Tests** to verify everything works

## Summary

**Data structures (last step):** Empty containers  
**Instructions (this step):** Functions that fill and use those containers  
**Next step:** Settlement logic (the math to execute batch at uniform price)

