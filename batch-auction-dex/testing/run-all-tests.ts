/**
 * Master test runner - Executes all 50 test runs
 * 
 * 5 strategies × 5 repetitions × 2 groups = 50 runs
 * Alternates RAW/BATCHED order to control for bias
 */

import { runTest, STRATEGIES } from "./run-test";

const STRATEGY_NAMES = [
  'mean-reversion',
  'momentum',
  'fixed-interval',
  'breakout',
  'contrarian',
];

const REPETITIONS = 5;

async function main() {
  console.log("\n");
  console.log("╔═══════════════════════════════════════════════════════════════════╗");
  console.log("║                  BATCH AUCTION VS RAYDIUM                         ║");
  console.log("║                  COMPREHENSIVE TEST SUITE                         ║");
  console.log("╚═══════════════════════════════════════════════════════════════════╝");
  console.log("\n");
  console.log(`Total strategies: ${STRATEGY_NAMES.length}`);
  console.log(`Repetitions per strategy: ${REPETITIONS}`);
  console.log(`Total test runs: ${STRATEGY_NAMES.length * REPETITIONS * 2} (${STRATEGY_NAMES.length * REPETITIONS} run-pairs)`);
  console.log(`Estimated time: ~${STRATEGY_NAMES.length * REPETITIONS * 2} hours`);
  console.log("\n");

  let completedRuns = 0;
  const totalRuns = STRATEGY_NAMES.length * REPETITIONS;

  // Loop through each strategy
  for (const strategyName of STRATEGY_NAMES) {
    const strategy = STRATEGIES[strategyName as keyof typeof STRATEGIES];

    console.log("\n");
    console.log("═".repeat(70));
    console.log(`STRATEGY: ${strategy.strategyName}`);
    console.log("═".repeat(70));
    console.log("\nStrategy Parameters:");
    console.log(JSON.stringify(strategy.strategyParams, null, 2));
    console.log("\n");

    // Run this strategy 5 times
    for (let rep = 1; rep <= REPETITIONS; rep++) {
      completedRuns++;

      // Alternate who goes first
      // Run 1, 3, 5: RAW first
      // Run 2, 4: BATCHED first
      const rawFirst = rep % 2 === 1;

      console.log("\n");
      console.log("─".repeat(70));
      console.log(`Run ${rep} of ${REPETITIONS} for ${strategy.strategyName}`);
      console.log(`Overall progress: ${completedRuns}/${totalRuns} run-pairs (${((completedRuns / totalRuns) * 100).toFixed(1)}%)`);
      console.log("─".repeat(70));
      console.log("\n");

      try {
        await runTest({
          strategyName: strategy.strategyName,
          strategy: strategy,
          runNumber: rep,
          rawFirst: rawFirst,
        });

        console.log(`✅ Run ${rep} complete`);

        // Brief pause between runs
        await sleep(5000);

      } catch (error) {
        console.error(`❌ Run ${rep} failed:`, error);
        console.log("Continuing to next run...\n");
      }
    }

    // Summary for this strategy
    console.log("\n");
    console.log("═".repeat(70));
    console.log(`STRATEGY COMPLETE: ${strategy.strategyName}`);
    console.log(`✓ Completed ${REPETITIONS} run-pairs`);
    console.log("═".repeat(70));
    console.log("\n");

    // Longer pause between strategies
    await sleep(10000);
  }

  // Final summary
  console.log("\n");
  console.log("╔═══════════════════════════════════════════════════════════════════╗");
  console.log("║                     ALL TESTS COMPLETE!                           ║");
  console.log("╚═══════════════════════════════════════════════════════════════════╝");
  console.log("\n");
  console.log(`Total run-pairs executed: ${completedRuns}`);
  console.log(`Total individual runs: ${completedRuns * 2}`);
  console.log(`Results saved to: ./testing/results/`);
  console.log("\n");
  console.log("Next step: Run analysis");
  console.log("  npm run analyze:results");
  console.log("\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

main()
  .then(() => {
    console.log("\n✅ Test suite completed successfully\n");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n❌ Test suite failed:", error);
    process.exit(1);
  });

