/**
 * BATCHED Bot: Uses batch auction system
 * 
 * Takes a strategy and submits orders to batch auction when signals trigger
 */

import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { TradeSignal, PriceData } from "../strategies/mean-reversion";
import { Program } from "@coral-xyz/anchor";
import { BatchAuctionDex } from "../../target/types/batch_auction_dex";

export interface BotConfig {
  botId: number;
  keypair: Keypair;
  tokenPair: string;
  strategy: (data: PriceData) => TradeSignal;
  strategyName: string;
  program: Program<BatchAuctionDex>;
  batchState: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  connection: Connection;
}

export interface TradeRecord {
  bot_id: number;
  group: 'BATCHED';
  strategy: string;
  run: number;
  trade_number: number;
  timestamp: number;
  block_slot: number;
  token_pair: string;
  direction: 'buy' | 'sell';
  amount_in: number;
  expected_price: number;
  execution_price: number;
  slippage_bps: number;
  slippage_usd: number;
  amount_out: number;
  gas_fee: number;
  batch_id: number;
}

export class BatchedBot {
  private config: BotConfig;
  private priceHistory: number[] = [];
  private trades: TradeRecord[] = [];
  private tradeCount = 0;
  private running = false;
  private runNumber = 0;
  private currentBatchId = 0;

  constructor(config: BotConfig) {
    this.config = config;
  }

  async start(runNumber: number, startingBatchId: number = 0) {
    this.runNumber = runNumber;
    this.currentBatchId = startingBatchId;
    this.running = true;
    this.tradeCount = 0;
    console.log(`[BATCHED Bot ${this.config.botId}] Started with ${this.config.strategyName} on ${this.config.tokenPair}`);
    
    // Main trading loop
    while (this.running) {
      await this.tick();
      await this.sleep(30_000); // Check every 30 seconds
    }
  }

  stop() {
    this.running = false;
    console.log(`[BATCHED Bot ${this.config.botId}] Stopped. Total trades: ${this.tradeCount}`);
  }

  private async tick() {
    try {
      // Get current price (from Raydium pool or other oracle)
      const currentPrice = await this.getMarketPrice();
      this.priceHistory.push(currentPrice);

      // Keep only last 30 prices
      if (this.priceHistory.length > 30) {
        this.priceHistory.shift();
      }

      // Build price data for strategy
      const priceData: PriceData = {
        current: currentPrice,
        history: this.priceHistory.slice(0, -1),
        timestamp: Date.now(),
      };

      // Check strategy
      const signal = this.config.strategy(priceData);

      if (signal.shouldTrade && signal.direction) {
        console.log(`[BATCHED Bot ${this.config.botId}] Signal: ${signal.direction} - ${signal.reason}`);
        await this.submitToBatch(signal, currentPrice);
      }
    } catch (error) {
      console.error(`[BATCHED Bot ${this.config.botId}] Error in tick:`, error);
    }
  }

  private async submitToBatch(signal: TradeSignal, expectedPrice: number) {
    try {
      const startTime = Date.now();
      
      // Get current batch state
      const batch = await this.config.program.account.batchState.fetch(this.config.batchState);
      const orderIndex = batch.orderCount;

      // Derive order PDA
      const [orderPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("order"),
          this.config.keypair.publicKey.toBuffer(),
          Buffer.from(new Uint8Array(new BigUint64Array([BigInt(batch.batchId.toNumber())]).buffer)),
          Buffer.from(new Uint8Array(new Uint32Array([orderIndex]).buffer))
        ],
        this.config.program.programId
      );

      // Derive escrow PDA
      const [escrowPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("escrow"),
          this.config.keypair.publicKey.toBuffer(),
          Buffer.from(new Uint8Array(new BigUint64Array([BigInt(batch.batchId.toNumber())]).buffer)),
          Buffer.from(new Uint8Array(new Uint32Array([orderIndex]).buffer))
        ],
        this.config.program.programId
      );

      const isBuy = signal.direction === 'buy';
      const tokenMint = isBuy ? this.config.quoteMint : this.config.baseMint;
      
      // Get user's token account
      // TODO: Get actual token accounts from bot config
      const userTokenAccount = PublicKey.default; // Placeholder

      // Submit order to batch
      await this.config.program.methods
        .submitOrder(
          new anchor.BN(signal.size * 1e6), // amount_in
          new anchor.BN(0), // min_amount_out (calculate based on slippage tolerance)
          isBuy
        )
        .accountsPartial({
          batchState: this.config.batchState,
          order: orderPda,
          tokenMint: tokenMint,
          userTokenAccount: userTokenAccount,
          escrowTokenAccount: escrowPda,
          user: this.config.keypair.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([this.config.keypair])
        .rpc();

      // Wait for batch to settle (up to 6 seconds)
      await this.sleep(6500);

      // Fetch settled batch to get clearing price
      const settledBatch = await this.config.program.account.batchState.fetch(this.config.batchState);
      const clearingPrice = Number(settledBatch.clearingPrice) / 1000; // Unscale

      // Claim the order
      // TODO: Implement claim logic

      const endTime = Date.now();
      const slot = await this.config.connection.getSlot();

      // Calculate slippage
      const slippage = (clearingPrice - expectedPrice) / expectedPrice;
      const slippageBps = Math.abs(slippage * 10000);

      // Record trade
      const trade: TradeRecord = {
        bot_id: this.config.botId,
        group: 'BATCHED',
        strategy: this.config.strategyName,
        run: this.runNumber,
        trade_number: ++this.tradeCount,
        timestamp: startTime,
        block_slot: slot,
        token_pair: this.config.tokenPair,
        direction: signal.direction!,
        amount_in: signal.size,
        expected_price: expectedPrice,
        execution_price: clearingPrice,
        slippage_bps: slippageBps,
        slippage_usd: Math.abs(slippage * signal.size * expectedPrice),
        amount_out: signal.size / clearingPrice,
        gas_fee: 0.000005,
        batch_id: batch.batchId.toNumber(),
      };

      this.trades.push(trade);
      
      console.log(
        `[BATCHED Bot ${this.config.botId}] Trade ${this.tradeCount}: ` +
        `${signal.direction} at ${clearingPrice.toFixed(2)} ` +
        `(slippage: ${slippageBps.toFixed(1)} bps, batch #${batch.batchId})`
      );
    } catch (error) {
      console.error(`[BATCHED Bot ${this.config.botId}] Batch submission failed:`, error);
    }
  }

  private async getMarketPrice(): Promise<number> {
    // TODO: Implement actual price oracle
    // For now, return mock price
    const basePrice = 200;
    const volatility = (Math.random() - 0.5) * 0.02;
    const lastPrice = this.priceHistory.length > 0 
      ? this.priceHistory[this.priceHistory.length - 1]
      : basePrice;
    
    return lastPrice * (1 + volatility);
  }

  getTrades(): TradeRecord[] {
    return this.trades;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

