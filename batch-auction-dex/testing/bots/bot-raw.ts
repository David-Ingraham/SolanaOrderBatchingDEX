/**
 * RAW Bot: Trades directly on Raydium
 * 
 * Takes a strategy and executes trades immediately on Raydium when signals trigger
 */

import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { TradeSignal, PriceData } from "../strategies/mean-reversion";
import fs from "fs";

export interface BotConfig {
  botId: number;
  keypair: Keypair;
  tokenPair: string;
  strategy: (data: PriceData) => TradeSignal;
  strategyName: string;
  raydiumPoolAddress: PublicKey;
  connection: Connection;
}

export interface TradeRecord {
  bot_id: number;
  group: 'RAW';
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
}

export class RawBot {
  private config: BotConfig;
  private priceHistory: number[] = [];
  private trades: TradeRecord[] = [];
  private tradeCount = 0;
  private running = false;
  private runNumber = 0;

  constructor(config: BotConfig) {
    this.config = config;
  }

  async start(runNumber: number) {
    this.runNumber = runNumber;
    this.running = true;
    this.tradeCount = 0;
    console.log(`[RAW Bot ${this.config.botId}] Started with ${this.config.strategyName} on ${this.config.tokenPair}`);
    
    // Main trading loop
    while (this.running) {
      await this.tick();
      await this.sleep(30_000); // Check every 30 seconds
    }
  }

  stop() {
    this.running = false;
    console.log(`[RAW Bot ${this.config.botId}] Stopped. Total trades: ${this.tradeCount}`);
  }

  private async tick() {
    try {
      // Get current price from Raydium pool
      const currentPrice = await this.getPoolPrice();
      this.priceHistory.push(currentPrice);

      // Keep only last 30 prices
      if (this.priceHistory.length > 30) {
        this.priceHistory.shift();
      }

      // Build price data for strategy
      const priceData: PriceData = {
        current: currentPrice,
        history: this.priceHistory.slice(0, -1), // All except current
        timestamp: Date.now(),
      };

      // Check strategy
      const signal = this.config.strategy(priceData);

      if (signal.shouldTrade && signal.direction) {
        console.log(`[RAW Bot ${this.config.botId}] Signal: ${signal.direction} - ${signal.reason}`);
        await this.executeTrade(signal, currentPrice);
      }
    } catch (error) {
      console.error(`[RAW Bot ${this.config.botId}] Error in tick:`, error);
    }
  }

  private async executeTrade(signal: TradeSignal, expectedPrice: number) {
    try {
      const startTime = Date.now();
      
      // TODO: Actual Raydium swap implementation
      // For now, simulate the swap with realistic slippage
      
      const { executionPrice, amountOut, gasUsed } = await this.swapOnRaydium(
        signal.direction!,
        signal.size,
        expectedPrice
      );

      const endTime = Date.now();
      const slot = await this.config.connection.getSlot();

      // Calculate slippage
      const slippage = (executionPrice - expectedPrice) / expectedPrice;
      const slippageBps = Math.abs(slippage * 10000);

      // Record trade
      const trade: TradeRecord = {
        bot_id: this.config.botId,
        group: 'RAW',
        strategy: this.config.strategyName,
        run: this.runNumber,
        trade_number: ++this.tradeCount,
        timestamp: startTime,
        block_slot: slot,
        token_pair: this.config.tokenPair,
        direction: signal.direction!,
        amount_in: signal.size,
        expected_price: expectedPrice,
        execution_price: executionPrice,
        slippage_bps: slippageBps,
        slippage_usd: Math.abs(slippage * signal.size * expectedPrice),
        amount_out: amountOut,
        gas_fee: gasUsed,
      };

      this.trades.push(trade);
      
      console.log(
        `[RAW Bot ${this.config.botId}] Trade ${this.tradeCount}: ` +
        `${signal.direction} at ${executionPrice.toFixed(2)} ` +
        `(slippage: ${slippageBps.toFixed(1)} bps)`
      );
    } catch (error) {
      console.error(`[RAW Bot ${this.config.botId}] Trade execution failed:`, error);
    }
  }

  private async getPoolPrice(): Promise<number> {
    // TODO: Implement actual Raydium pool price fetch
    // For now, return mock price with some volatility
    const basePrice = 200; // 1 SOL = 200 USDC
    const volatility = (Math.random() - 0.5) * 0.02; // ±1% random walk
    const lastPrice = this.priceHistory.length > 0 
      ? this.priceHistory[this.priceHistory.length - 1]
      : basePrice;
    
    return lastPrice * (1 + volatility);
  }

  private async swapOnRaydium(
    direction: 'buy' | 'sell',
    size: number,
    expectedPrice: number
  ): Promise<{ executionPrice: number; amountOut: number; gasUsed: number }> {
    // TODO: Implement actual Raydium swap CPI
    // For now, simulate realistic slippage based on size
    
    // Simulate transaction delay
    await this.sleep(400 + Math.random() * 200); // 400-600ms

    // Calculate slippage based on trade size (larger = more slippage)
    const slippageBps = 10 + (size / 1000) * 5; // Base 10 bps + size-dependent
    const slippageMultiplier = direction === 'buy' 
      ? (1 + slippageBps / 10000) 
      : (1 - slippageBps / 10000);

    const executionPrice = expectedPrice * slippageMultiplier;
    const amountOut = size / executionPrice;
    const gasUsed = 0.000005; // ~0.000005 SOL per transaction

    return { executionPrice, amountOut, gasUsed };
  }

  getTrades(): TradeRecord[] {
    return this.trades;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export function saveTradesTo CSV(trades: TradeRecord[], filename: string) {
  const headers = Object.keys(trades[0]).join(',');
  const rows = trades.map(t => Object.values(t).join(','));
  const csv = [headers, ...rows].join('\n');
  
  fs.appendFileSync(filename, csv + '\n');
}

