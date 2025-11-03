/**
 * Run a single test: RAW group then BATCHED group (or reverse)
 * 
 * Executes 15 bots for 30 minutes per group
 * Manages batch creation for BATCHED group
 * Collects all metrics to CSV
 */

import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { Program } from "@coral-xyz/anchor";
import { BatchAuctionDex } from "../target/types/batch_auction_dex";
import { RawBot, TradeRecord as RawTradeRecord } from "./bots/bot-raw";
import { BatchedBot } from "./bots/bot-batched";
import fs from "fs";

// Import all strategies
import * as meanReversion from "./strategies/mean-reversion";
import * as momentum from "./strategies/momentum";
import * as fixedInterval from "./strategies/fixed-interval";
import * as breakout from "./strategies/breakout";
import * as contrarian from "./strategies/contrarian";

interface TestConfig {
  strategyName: string;
  strategy: any;
  runNumber: number;
  rawFirst: boolean; // If true, RAW goes first, else BATCHED goes first
}

interface Config {
  network: string;
  programId: string;
  tokens: any;
  raydiumPools: any;
  bots: any[];
  liquidityProvider: any;
}

const TEST_DURATION_MS = 30 * 60 * 1000; // 30 minutes
const BATCH_WINDOW_MS = 6 * 1000; // 6 seconds

export async function runTest(config: TestConfig) {
  console.log("\n" + "=".repeat(70));
  console.log(`TEST RUN: ${config.strategyName} - Run #${config.runNumber}`);
  console.log(`Order: ${config.rawFirst ? 'RAW → BATCHED' : 'BATCHED → RAW'}`);
  console.log("=".repeat(70) + "\n");

  // Load saved config
  const savedConfig: Config = JSON.parse(
    fs.readFileSync("./testing/config.json", "utf-8")
  );

  const connection = new Connection(savedConfig.network, "confirmed");
  const program = anchor.workspace.BatchAuctionDex as Program<BatchAuctionDex>;

  // Snapshot initial pool states
  console.log("Snapshot pool states...");
  const initialPoolStates = await snapshotPoolStates(connection, savedConfig.raydiumPools);
  console.log("✓ Pool states recorded\n");

  // Run tests in order
  if (config.rawFirst) {
    await runRawGroup(config, savedConfig, connection);
    await runBatchedGroup(config, savedConfig, connection, program);
  } else {
    await runBatchedGroup(config, savedConfig, connection, program);
    await runRawGroup(config, savedConfig, connection);
  }

  // Restore pool states (optional)
  console.log("\nRestoring pool states...");
  await restorePoolStates(connection, savedConfig.raydiumPools, initialPoolStates);
  console.log("✓ Pools restored\n");

  console.log("=".repeat(70));
  console.log(`TEST COMPLETE: ${config.strategyName} - Run #${config.runNumber}`);
  console.log("=".repeat(70) + "\n");
}

async function runRawGroup(
  config: TestConfig,
  savedConfig: Config,
  connection: Connection
) {
  console.log("\n" + "-".repeat(70));
  console.log("STARTING RAW GROUP");
  console.log("-".repeat(70) + "\n");

  const bots: RawBot[] = [];

  // Create 15 RAW bots
  for (let i = 0; i < 15; i++) {
    const botConfig = savedConfig.bots[i];
    const keypair = Keypair.fromSecretKey(new Uint8Array(botConfig.keypair));
    
    // Determine which Raydium pool this bot uses
    const poolAddress = getPoolForTokenPair(botConfig.tokenPair, savedConfig.raydiumPools);

    const bot = new RawBot({
      botId: i + 1,
      keypair,
      tokenPair: botConfig.tokenPair,
      strategy: config.strategy.shouldTrade,
      strategyName: config.strategyName,
      raydiumPoolAddress: new PublicKey(poolAddress),
      connection,
    });

    bots.push(bot);
  }

  // Start all bots
  const botPromises = bots.map(bot => bot.start(config.runNumber));

  // Run for TEST_DURATION_MS
  await sleep(TEST_DURATION_MS);

  // Stop all bots
  bots.forEach(bot => bot.stop());

  // Wait for bots to finish
  await Promise.all(botPromises);

  // Collect all trades
  const allTrades: RawTradeRecord[] = [];
  bots.forEach(bot => {
    allTrades.push(...bot.getTrades());
  });

  // Save to CSV
  const filename = `./testing/results/${config.strategyName.replace(/\s/g, '_')}_run${config.runNumber}_RAW.csv`;
  saveTradesToCSV(allTrades, filename);
  console.log(`✓ Saved ${allTrades.length} trades to ${filename}`);

  console.log("\n" + "-".repeat(70));
  console.log("RAW GROUP COMPLETE");
  console.log("-".repeat(70) + "\n");
}

async function runBatchedGroup(
  config: TestConfig,
  savedConfig: Config,
  connection: Connection,
  program: Program<BatchAuctionDex>
) {
  console.log("\n" + "-".repeat(70));
  console.log("STARTING BATCHED GROUP");
  console.log("-".repeat(70) + "\n");

  const bots: BatchedBot[] = [];
  let currentBatchId = 0;

  // Initialize first batch for each token pair
  console.log("Initializing batches...");
  const batchStates = await initializeBatches(program, savedConfig);
  console.log("✓ Batches initialized\n");

  // Create 15 BATCHED bots
  for (let i = 0; i < 15; i++) {
    const botConfig = savedConfig.bots[i];
    const keypair = Keypair.fromSecretKey(new Uint8Array(botConfig.keypair));
    
    const { baseMint, quoteMint, batchState } = getBatchInfoForTokenPair(
      botConfig.tokenPair,
      savedConfig.tokens,
      batchStates
    );

    const bot = new BatchedBot({
      botId: i + 1,
      keypair,
      tokenPair: botConfig.tokenPair,
      strategy: config.strategy.shouldTrade,
      strategyName: config.strategyName,
      program,
      batchState,
      baseMint: new PublicKey(baseMint),
      quoteMint: new PublicKey(quoteMint),
      connection,
    });

    bots.push(bot);
  }

  // Start all bots
  const botPromises = bots.map(bot => bot.start(config.runNumber, currentBatchId));

  // Batch rotation loop (every 6 seconds for 30 minutes)
  const startTime = Date.now();
  while (Date.now() - startTime < TEST_DURATION_MS) {
    // Wait for current batch window
    await sleep(BATCH_WINDOW_MS);

    // Settle current batches
    console.log(`Settling batch #${currentBatchId}...`);
    await settleBatches(program, batchStates);

    // Initialize next batch
    currentBatchId++;
    await initializeBatchesWithId(program, savedConfig, currentBatchId);
    console.log(`✓ Batch #${currentBatchId} initialized`);
  }

  // Stop all bots
  bots.forEach(bot => bot.stop());

  // Wait for bots to finish
  await Promise.all(botPromises);

  // Collect all trades
  const allTrades: any[] = [];
  bots.forEach(bot => {
    allTrades.push(...bot.getTrades());
  });

  // Save to CSV
  const filename = `./testing/results/${config.strategyName.replace(/\s/g, '_')}_run${config.runNumber}_BATCHED.csv`;
  saveTradesToCSV(allTrades, filename);
  console.log(`✓ Saved ${allTrades.length} trades to ${filename}`);

  console.log("\n" + "-".repeat(70));
  console.log("BATCHED GROUP COMPLETE");
  console.log("-".repeat(70) + "\n");
}

// Helper functions

function getPoolForTokenPair(tokenPair: string, raydiumPools: any): string {
  const poolMap: { [key: string]: string } = {
    "SOL/USDC": raydiumPools.SOL_USDC,
    "RAY/USDC": raydiumPools.RAY_USDC,
    "BONK/SOL": raydiumPools.BONK_SOL,
  };
  return poolMap[tokenPair];
}

function getBatchInfoForTokenPair(
  tokenPair: string,
  tokens: any,
  batchStates: any
): { baseMint: string; quoteMint: string; batchState: PublicKey } {
  const pairMap: { [key: string]: { baseMint: string; quoteMint: string; batchState: PublicKey } } = {
    "SOL/USDC": {
      baseMint: tokens.SOL,
      quoteMint: tokens.USDC,
      batchState: batchStates.SOL_USDC,
    },
    "RAY/USDC": {
      baseMint: tokens.RAY,
      quoteMint: tokens.USDC,
      batchState: batchStates.RAY_USDC,
    },
    "BONK/SOL": {
      baseMint: tokens.BONK,
      quoteMint: tokens.SOL,
      batchState: batchStates.BONK_SOL,
    },
  };
  return pairMap[tokenPair];
}

async function initializeBatches(program: Program<BatchAuctionDex>, config: Config): Promise<any> {
  // TODO: Initialize batch PDAs for all token pairs
  return {
    SOL_USDC: PublicKey.default,
    RAY_USDC: PublicKey.default,
    BONK_SOL: PublicKey.default,
  };
}

async function initializeBatchesWithId(program: Program<BatchAuctionDex>, config: Config, batchId: number): Promise<void> {
  // TODO: Initialize new batches with specific ID
}

async function settleBatches(program: Program<BatchAuctionDex>, batchStates: any): Promise<void> {
  // TODO: Settle all active batches
}

async function snapshotPoolStates(connection: Connection, pools: any): Promise<any> {
  // TODO: Record current pool reserves
  return {};
}

async function restorePoolStates(connection: Connection, pools: any, snapshot: any): Promise<void> {
  // TODO: Add/remove liquidity to restore pools to initial state
}

function saveTradesToCSV(trades: any[], filename: string) {
  if (trades.length === 0) return;

  const headers = Object.keys(trades[0]).join(',');
  const rows = trades.map(t => Object.values(t).join(','));
  const csv = [headers, ...rows].join('\n');
  
  fs.writeFileSync(filename, csv);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Export strategy map
export const STRATEGIES = {
  'mean-reversion': meanReversion,
  'momentum': momentum,
  'fixed-interval': fixedInterval,
  'breakout': breakout,
  'contrarian': contrarian,
};

