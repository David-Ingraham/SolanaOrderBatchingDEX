use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer, Mint};

declare_id!("J2NURhF5smTAVEArMJmrix2rcu8myiQcYPQL8tf1uFCD");

// Constants
pub const BATCH_WINDOW_SLOTS: u64 = 15; // Increased for multi-order testing (25 for devnet)
// NO MAX_ORDERS_PER_BATCH - we don't store orders in BatchState, so no limit needed!
// Each order is its own PDA, settlement is O(1) aggregation, not O(n) iteration

// For mock Raydium on localnet - simulates 1% slippage
pub const MOCK_RAYDIUM_SLIPPAGE_BPS: u64 = 100; // 100 basis points = 1%

#[program]
pub mod batch_auction_dex {
    use super::*;

    /// Initialize a new batch state for a token pair
    /// batch_id allows sequential batches: #0, #1, #2, etc.
    pub fn initialize_batch(
        ctx: Context<InitializeBatch>,
        base_mint: Pubkey,
        quote_mint: Pubkey,
        batch_id: u64,
    ) -> Result<()> {
        let batch = &mut ctx.accounts.batch_state;
        let clock = Clock::get()?;
        
        batch.batch_id = batch_id;
        batch.start_slot = clock.slot;
        batch.end_slot = clock.slot + BATCH_WINDOW_SLOTS;
        batch.order_count = 0;
        batch.total_buy_base = 0;
        batch.total_buy_quote = 0;
        batch.total_sell_base = 0;
        batch.total_sell_quote = 0;
        batch.status = BatchStatus::Open;
        batch.clearing_price = 0;
        batch.base_mint = base_mint;
        batch.quote_mint = quote_mint;
        batch.bump = ctx.bumps.batch_state;
        
        msg!("Initialized batch #{} for pair {:?}/{:?}", batch.batch_id, base_mint, quote_mint);
        Ok(())
    }

    /// Submit an order to the current batch
    pub fn submit_order(
        ctx: Context<SubmitOrder>,
        amount_in: u64,
        min_amount_out: u64,
        is_buy: bool,
    ) -> Result<()> {
        let batch = &mut ctx.accounts.batch_state;
        let order = &mut ctx.accounts.order;
        let clock = Clock::get()?;
        
        // Verify batch is still open
        require!(
            batch.status == BatchStatus::Open,
            ErrorCode::BatchNotOpen
        );
        
        // Check if batch window has expired and should close
        if clock.slot >= batch.end_slot {
            batch.status = BatchStatus::Closed;
            return Err(ErrorCode::BatchClosed.into());
        }
        
        // No order limit check needed - each order is a separate PDA!
        
        // Transfer tokens from user to escrow
        let cpi_accounts = Transfer {
            from: ctx.accounts.user_token_account.to_account_info(),
            to: ctx.accounts.escrow_token_account.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new(cpi_program, cpi_accounts);
        token::transfer(cpi_ctx, amount_in)?;
        
        msg!("Transferred {} tokens to escrow", amount_in);
        
        // Initialize order account
        order.user = ctx.accounts.user.key();
        order.batch_id = batch.batch_id;
        order.is_buy = is_buy;
        order.amount_in = amount_in;
        order.min_amount_out = min_amount_out;
        order.token_in = if is_buy { batch.quote_mint } else { batch.base_mint };
        order.token_out = if is_buy { batch.base_mint } else { batch.quote_mint };
        order.executed = false;
        order.amount_received = 0;
        order.escrow_account = ctx.accounts.escrow_token_account.key();
        order.submitted_at = clock.unix_timestamp;
        order.bump = ctx.bumps.order;
        
        // Update batch statistics
        if is_buy {
            batch.total_buy_quote += amount_in;
            // User is offering quote tokens to buy base
        } else {
            batch.total_sell_base += amount_in;
            // User is offering base tokens to sell for quote
        }
        
        batch.order_count += 1;
        
        msg!("Order submitted: user={:?}, batch={}, is_buy={}, amount={}", 
             ctx.accounts.user.key(), batch.batch_id, is_buy, amount_in);
        
        Ok(())
    }

    /// Settle the batch - calculate clearing price and execute
    /// For now, this just calculates the price and marks batch as executed
    /// Later we'll add Raydium integration to actually swap on their pools
    pub fn settle_batch(
        ctx: Context<SettleBatch>,
    ) -> Result<()> {
        let batch = &mut ctx.accounts.batch_state;
        let clock = Clock::get()?;
        
        // STEP 1: Verify batch is ready to settle
        // -------------------------------------
        // Batch must be Open or Closed (not already Executed)
        require!(
            batch.status == BatchStatus::Open || batch.status == BatchStatus::Closed,
            ErrorCode::BatchAlreadySettled
        );
        
        // Must be past the batch end time
        require!(
            clock.slot >= batch.end_slot,
            ErrorCode::BatchNotClosed
        );
        
        // Close the batch if still open
        if batch.status == BatchStatus::Open {
            batch.status = BatchStatus::Closed;
        }
        
        msg!("Settling batch #{}: {} orders", batch.batch_id, batch.order_count);
        
        // STEP 2: Calculate clearing price
        // --------------------------------
        // Clearing price = price where supply meets demand
        // If no internal matching possible, we'll route everything to Raydium
        
        let clearing_price = if batch.order_count == 0 {
            // No orders, nothing to do
            msg!("Batch has no orders");
            0
        } else {
            let net_base_demand = batch.total_buy_quote; // How much quote offered for base
            let net_base_supply = batch.total_sell_base; // How much base offered
            
            if net_base_supply == 0 && net_base_demand > 0 {
                // All buys, no internal sellers
                // Cannot calculate internal clearing price
                // Will route all buy orders to Raydium
                msg!("All buy orders, no internal sellers - will route to Raydium");
                0  // Signal: no internal matching, use Raydium only
                
            } else if net_base_demand == 0 && net_base_supply > 0 {
                // All sells, no internal buyers
                // Cannot calculate internal clearing price
                // Will route all sell orders to Raydium
                msg!("All sell orders, no internal buyers - will route to Raydium");
                0  // Signal: no internal matching, use Raydium only
                
            } else if net_base_supply > 0 && net_base_demand > 0 {
                // Mixed orders: calculate clearing price for internal matching
                // Price = quote_offered / base_offered (scaled to prevent rounding to zero)
                // Scale by 1e3 to handle decimal differences and get price in "quote per base"
                let price = net_base_demand
                    .checked_mul(1000).unwrap_or(0)
                    .checked_div(net_base_supply).unwrap_or(0);
                msg!("Internal matching possible at clearing price: {}", price);
                price
                
            } else {
                // Edge case: both are 0 (shouldn't happen if order_count > 0)
                msg!("Warning: Invalid batch state");
                0
            }
        };
        
        batch.clearing_price = clearing_price;
        
        msg!("Calculated clearing price: {} quote per base", clearing_price);
        
        // STEP 3: Execute swap (Mock Raydium on localnet, real CPI on devnet)
        // --------------------------------------------------------------------
        
        if clearing_price == 0 {
            // No internal matching possible - route ALL to external liquidity
            msg!("No internal matching - routing to external AMM");
            
            // On devnet with real Raydium, we'd do:
            // raydium_cpi::swap(ctx.remaining_accounts, batch.total_buy_quote or batch.total_sell_base)
            
            // For localnet: mock the swap by simulating slippage
            msg!("MOCK SWAP: Simulating external AMM with 1% slippage");
            
        } else {
            // Internal matching worked - calculate net to route externally
            let buys_need_base = batch.total_buy_quote.checked_div(clearing_price).unwrap_or(0);
            let sells_have_base = batch.total_sell_base;
            
            if buys_need_base > sells_have_base {
                // More buyers than sellers - buy shortage from external AMM
                let shortage = buys_need_base - sells_have_base;
                msg!("Internal matching complete. Need to BUY {} base from external AMM", shortage);
                
                // On devnet: raydium_cpi::swap_buy(shortage)
                // For localnet: mock
                msg!("MOCK SWAP: Buying {} base tokens from AMM", shortage);
                
            } else if sells_have_base > buys_need_base {
                // More sellers than buyers - sell excess to external AMM
                let excess = sells_have_base - buys_need_base;
                msg!("Internal matching complete. Need to SELL {} base to external AMM", excess);
                
                // On devnet: raydium_cpi::swap_sell(excess)
                // For localnet: mock
                msg!("MOCK SWAP: Selling {} base tokens to AMM", excess);
                
            } else {
                // Perfectly balanced - no external swap needed!
                msg!("Perfect internal matching - no external swap needed!");
            }
        }
        
        // STEP 4: Mark batch as executed
        // -------------------------------
        batch.status = BatchStatus::Executed;
        
        msg!("Batch #{} settled successfully at price {}", batch.batch_id, clearing_price);
        
        Ok(())
    }

    /// Claim tokens from a settled batch
    /// Users call this after settlement to get their tokens at clearing price
    pub fn claim_order(
        ctx: Context<ClaimOrder>,
    ) -> Result<()> {
        let batch = &ctx.accounts.batch_state;
        let order = &mut ctx.accounts.order;
        
        // STEP 1: Verify batch is executed
        // ---------------------------------
        require!(
            batch.status == BatchStatus::Executed,
            ErrorCode::BatchNotExecuted
        );
        
        // STEP 2: Verify order hasn't been claimed yet
        // --------------------------------------------
        require!(
            !order.executed,
            ErrorCode::OrderAlreadyExecuted
        );
        
        // STEP 3: Calculate how much user gets at clearing price
        // -------------------------------------------------------
        let amount_to_receive = if order.is_buy {
            // User bought base with quote at clearing price
            // They deposited quote tokens, they get base tokens
            // amount_base = (amount_quote * 1000) / clearing_price (unscale the price)
            if batch.clearing_price > 0 {
                order.amount_in
                    .checked_mul(1000).unwrap_or(0)
                    .checked_div(batch.clearing_price).unwrap_or(0)
            } else {
                0
            }
        } else {
            // User sold base for quote at clearing price
            // They deposited base tokens, they get quote tokens
            // amount_quote = (amount_base * clearing_price) / 1000 (unscale the price)
            order.amount_in
                .checked_mul(batch.clearing_price).unwrap_or(0)
                .checked_div(1000).unwrap_or(0)
        };
        
        // STEP 4: Verify slippage protection
        // -----------------------------------
        require!(
            amount_to_receive >= order.min_amount_out,
            ErrorCode::SlippageExceeded
        );
        
        // STEP 5: Transfer tokens from program to user
        // --------------------------------------------
        
        // Transfer output tokens to user
        let cpi_accounts = Transfer {
            from: ctx.accounts.program_token_account.to_account_info(),
            to: ctx.accounts.user_token_account.to_account_info(),
            authority: ctx.accounts.batch_state.to_account_info(),
        };
        
        let base_mint = batch.base_mint.key();
        let quote_mint = batch.quote_mint.key();
        let batch_id_bytes = batch.batch_id.to_le_bytes();
        let seeds = &[
            b"batch".as_ref(),
            base_mint.as_ref(),
            quote_mint.as_ref(),
            batch_id_bytes.as_ref(),
            &[batch.bump],
        ];
        let signer = &[&seeds[..]];
        
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);
        token::transfer(cpi_ctx, amount_to_receive)?;
        
        order.amount_received = amount_to_receive;
        order.executed = true;
        
        msg!("User {:?} claimed order: received {} tokens", 
             ctx.accounts.user.key(), amount_to_receive);
        
        Ok(())
    }
}

// ============================================================================
// Account Validation Structs
// ============================================================================

#[derive(Accounts)]
#[instruction(base_mint: Pubkey, quote_mint: Pubkey, batch_id: u64)]
pub struct InitializeBatch<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + BatchState::LEN,
        seeds = [b"batch", base_mint.as_ref(), quote_mint.as_ref(), &batch_id.to_le_bytes()],
        bump
    )]
    pub batch_state: Account<'info, BatchState>,
    
    #[account(mut)]
    pub authority: Signer<'info>,
    
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(amount_in: u64, min_amount_out: u64, is_buy: bool)]
pub struct SubmitOrder<'info> {
    #[account(mut)]
    pub batch_state: Account<'info, BatchState>,
    
    #[account(
        init,
        payer = user,
        space = 8 + Order::LEN,
        seeds = [
            b"order",
            user.key().as_ref(),
            &batch_state.batch_id.to_le_bytes(),
            &batch_state.order_count.to_le_bytes()
        ],
        bump
    )]
    pub order: Account<'info, Order>,
    
    /// Token mint for the input token
    pub token_mint: Account<'info, Mint>,
    
    /// User's token account (source of tokens being deposited)
    #[account(
        mut,
        constraint = user_token_account.mint == token_mint.key()
    )]
    pub user_token_account: Account<'info, TokenAccount>,
    
    /// Escrow token account to hold tokens during batch
    #[account(
        init,
        payer = user,
        token::mint = token_mint,
        token::authority = batch_state,
        seeds = [
            b"escrow",
            user.key().as_ref(),
            &batch_state.batch_id.to_le_bytes(),
            &batch_state.order_count.to_le_bytes()
        ],
        bump
    )]
    pub escrow_token_account: Account<'info, TokenAccount>,
    
    #[account(mut)]
    pub user: Signer<'info>,
    
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct SettleBatch<'info> {
    #[account(mut)]
    pub batch_state: Account<'info, BatchState>,
    
    // In future: will need Raydium pool accounts here for CPI
    // For now, just the batch state is enough
}

#[derive(Accounts)]
pub struct ClaimOrder<'info> {
    #[account(mut)]
    pub batch_state: Account<'info, BatchState>,
    
    #[account(
        mut,
        constraint = order.user == user.key() @ ErrorCode::UnauthorizedUser,
        constraint = order.batch_id == batch_state.batch_id @ ErrorCode::InvalidBatchId
    )]
    pub order: Account<'info, Order>,
    
    /// Program's token account holding the output tokens
    #[account(mut)]
    pub program_token_account: Account<'info, TokenAccount>,
    
    /// User's token account to receive output tokens
    #[account(mut)]
    pub user_token_account: Account<'info, TokenAccount>,
    
    pub user: Signer<'info>,
    
    pub token_program: Program<'info, Token>,
}

// ============================================================================
// Account Structures
// ============================================================================

/// Tracks the current batch state and aggregated order information
#[account]
pub struct BatchState {
    /// Unique identifier for this batch (increments each batch)
    pub batch_id: u64,
    
    /// Slot when this batch started accepting orders
    pub start_slot: u64,
    
    /// Slot when this batch will close (start_slot + BATCH_WINDOW_SLOTS)
    pub end_slot: u64,
    
    /// Number of orders currently in this batch
    pub order_count: u32,
    
    /// Total amount of base token (e.g., SOL) being bought
    pub total_buy_base: u64,
    
    /// Total amount of quote token (e.g., USDC) being offered for buys
    pub total_buy_quote: u64,
    
    /// Total amount of base token being sold
    pub total_sell_base: u64,
    
    /// Total amount of quote token expected from sells
    pub total_sell_quote: u64,
    
    /// Current status of the batch
    pub status: BatchStatus,
    
    /// Clearing price (base per quote) calculated after batch closes
    /// Set to 0 until settlement
    pub clearing_price: u64,
    
    /// Token pair for this batch
    pub base_mint: Pubkey,  // e.g., SOL
    pub quote_mint: Pubkey, // e.g., USDC
    
    /// Bump seed for PDA derivation
    pub bump: u8,
}

/// Individual user order within a batch
#[account]
pub struct Order {
    /// User who submitted this order
    pub user: Pubkey,
    
    /// Which batch this order belongs to
    pub batch_id: u64,
    
    /// Is this a buy order (true) or sell order (false)?
    pub is_buy: bool,
    
    /// Amount of input token user is providing
    pub amount_in: u64,
    
    /// Minimum amount of output token user expects
    pub min_amount_out: u64,
    
    /// Input token mint
    pub token_in: Pubkey,
    
    /// Output token mint
    pub token_out: Pubkey,
    
    /// Has this order been executed/settled?
    pub executed: bool,
    
    /// Actual amount received after execution (0 until settled)
    pub amount_received: u64,
    
    /// User's escrow token account holding their input tokens
    pub escrow_account: Pubkey,
    
    /// Timestamp when order was submitted (for tracking)
    pub submitted_at: i64,
    
    /// Bump seed for PDA derivation
    pub bump: u8,
}

// ============================================================================
// Enums
// ============================================================================

/// Status of a batch
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug)]
pub enum BatchStatus {
    /// Batch is currently accepting orders
    Open,
    
    /// Batch window has closed, awaiting settlement
    Closed,
    
    /// Batch has been settled and executed on AMM
    Executed,
    
    /// Batch was cancelled (emergency only)
    Cancelled,
}

// ============================================================================
// Space Calculations (for account rent)
// ============================================================================

impl BatchState {
    pub const LEN: usize = 8  // discriminator
        + 8  // batch_id
        + 8  // start_slot
        + 8  // end_slot
        + 4  // order_count
        + 8  // total_buy_base
        + 8  // total_buy_quote
        + 8  // total_sell_base
        + 8  // total_sell_quote
        + 1 + 8  // status enum (1 byte discriminator + max variant size)
        + 8  // clearing_price
        + 32 // base_mint
        + 32 // quote_mint
        + 1; // bump
}

impl Order {
    pub const LEN: usize = 8  // discriminator
        + 32 // user
        + 8  // batch_id
        + 1  // is_buy
        + 8  // amount_in
        + 8  // min_amount_out
        + 32 // token_in
        + 32 // token_out
        + 1  // executed
        + 8  // amount_received
        + 32 // escrow_account
        + 8  // submitted_at
        + 1; // bump
}

// ============================================================================
// Error Codes
// ============================================================================

#[error_code]
pub enum ErrorCode {
    #[msg("Batch is not in Open status")]
    BatchNotOpen,
    
    #[msg("Batch window has closed")]
    BatchClosed,
    
    // REMOVED: No longer needed - no order cap!
    // #[msg("Batch has reached maximum order capacity")]
    // BatchFull,
    
    #[msg("Order has already been executed")]
    OrderAlreadyExecuted,
    
    #[msg("Batch has not closed yet")]
    BatchNotClosed,
    
    #[msg("Invalid token mint for this batch")]
    InvalidTokenMint,
    
    #[msg("Batch has already been settled")]
    BatchAlreadySettled,
    
    #[msg("Batch has not been executed yet")]
    BatchNotExecuted,
    
    #[msg("Slippage tolerance exceeded")]
    SlippageExceeded,
    
    #[msg("Unauthorized user")]
    UnauthorizedUser,
    
    #[msg("Invalid batch ID")]
    InvalidBatchId,
}
