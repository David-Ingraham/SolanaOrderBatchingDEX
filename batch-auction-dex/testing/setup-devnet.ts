import * as anchor from "@coral-xyz/anchor";
import { 
  Connection, 
  Keypair, 
  PublicKey,
  LAMPORTS_PER_SOL 
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import fs from "fs";

/**
 * One-time setup script for devnet testing environment
 * 
 * Creates:
 * - 4 SPL tokens (devUSDC, devSOL, devRAY, devBONK)
 * - 3 Raydium pools with massive liquidity
 * - 15 bot wallets with starting capital
 * - Saves all config to config.json
 */

const DEVNET_RPC = "https://api.devnet.solana.com";

interface BotConfig {
  keypair: number[];
  publicKey: string;
  tokenPair: string;
  solAccount?: string;
  usdcAccount?: string;
  rayAccount?: string;
  bonkAccount?: string;
}

interface Config {
  network: string;
  programId: string;
  tokens: {
    USDC: string;
    SOL: string;
    RAY: string;
    BONK: string;
  };
  raydiumPools: {
    SOL_USDC: string;
    RAY_USDC: string;
    BONK_SOL: string;
  };
  bots: BotConfig[];
  liquidityProvider: {
    keypair: number[];
    publicKey: string;
  };
}

async function main() {
  console.log("=".repeat(60));
  console.log("DEVNET TESTING ENVIRONMENT SETUP");
  console.log("=".repeat(60));
  console.log();

  const connection = new Connection(DEVNET_RPC, "confirmed");
  
  // Create liquidity provider wallet
  console.log("Step 1: Creating liquidity provider wallet...");
  const liquidityProvider = Keypair.generate();
  
  // Airdrop SOL to liquidity provider
  console.log("  Requesting airdrop...");
  const airdropSig = await connection.requestAirdrop(
    liquidityProvider.publicKey,
    100 * LAMPORTS_PER_SOL
  );
  await connection.confirmTransaction(airdropSig);
  console.log(`  ✓ Liquidity provider: ${liquidityProvider.publicKey.toBase58()}`);
  console.log();

  // Step 2: Create SPL tokens
  console.log("Step 2: Creating SPL tokens...");
  
  const usdcMint = await createMint(
    connection,
    liquidityProvider,
    liquidityProvider.publicKey,
    null,
    6 // USDC has 6 decimals
  );
  console.log(`  ✓ devUSDC: ${usdcMint.toBase58()}`);

  const solMint = await createMint(
    connection,
    liquidityProvider,
    liquidityProvider.publicKey,
    null,
    9 // SOL has 9 decimals
  );
  console.log(`  ✓ devSOL: ${solMint.toBase58()}`);

  const rayMint = await createMint(
    connection,
    liquidityProvider,
    liquidityProvider.publicKey,
    null,
    6 // RAY has 6 decimals
  );
  console.log(`  ✓ devRAY: ${rayMint.toBase58()}`);

  const bonkMint = await createMint(
    connection,
    liquidityProvider,
    liquidityProvider.publicKey,
    null,
    5 // BONK has 5 decimals
  );
  console.log(`  ✓ devBONK: ${bonkMint.toBase58()}`);
  console.log();

  // Step 3: Mint massive token supplies to liquidity provider
  console.log("Step 3: Minting token supplies...");
  
  const lpUsdcAccount = await getOrCreateAssociatedTokenAccount(
    connection,
    liquidityProvider,
    usdcMint,
    liquidityProvider.publicKey
  );
  await mintTo(
    connection,
    liquidityProvider,
    usdcMint,
    lpUsdcAccount.address,
    liquidityProvider,
    1_000_000_000 * 1e6 // 1 billion USDC
  );
  console.log("  ✓ Minted 1,000,000,000 USDC");

  const lpSolAccount = await getOrCreateAssociatedTokenAccount(
    connection,
    liquidityProvider,
    solMint,
    liquidityProvider.publicKey
  );
  await mintTo(
    connection,
    liquidityProvider,
    solMint,
    lpSolAccount.address,
    liquidityProvider,
    10_000_000 * 1e9 // 10 million SOL
  );
  console.log("  ✓ Minted 10,000,000 SOL");

  const lpRayAccount = await getOrCreateAssociatedTokenAccount(
    connection,
    liquidityProvider,
    rayMint,
    liquidityProvider.publicKey
  );
  await mintTo(
    connection,
    liquidityProvider,
    rayMint,
    lpRayAccount.address,
    liquidityProvider,
    100_000_000 * 1e6 // 100 million RAY
  );
  console.log("  ✓ Minted 100,000,000 RAY");

  const lpBonkAccount = await getOrCreateAssociatedTokenAccount(
    connection,
    liquidityProvider,
    bonkMint,
    liquidityProvider.publicKey
  );
  await mintTo(
    connection,
    liquidityProvider,
    bonkMint,
    lpBonkAccount.address,
    liquidityProvider,
    10_000_000_000 * 1e5 // 10 billion BONK
  );
  console.log("  ✓ Minted 10,000,000,000 BONK");
  console.log();

  // Step 4: Create Raydium pools
  console.log("Step 4: Creating Raydium pools...");
  console.log("  ⚠️  MANUAL STEP REQUIRED:");
  console.log("  Go to https://raydium.io (switch to devnet)");
  console.log("  Create these 3 pools:");
  console.log();
  console.log("  Pool 1: SOL/USDC");
  console.log("    - Add 1,000,000 SOL");
  console.log("    - Add 200,000,000 USDC");
  console.log("    - Initial price: 1 SOL = 200 USDC");
  console.log();
  console.log("  Pool 2: RAY/USDC");
  console.log("    - Add 10,000,000 RAY");
  console.log("    - Add 20,000,000 USDC");
  console.log("    - Initial price: 1 RAY = 2 USDC");
  console.log();
  console.log("  Pool 3: BONK/SOL");
  console.log("    - Add 1,000,000,000 BONK");
  console.log("    - Add 5,000 SOL");
  console.log("    - Initial price: 200,000 BONK = 1 SOL");
  console.log();
  console.log("  After creating pools, enter the pool addresses below.");
  console.log("  (Press Ctrl+C to exit and run this script again with pool addresses)");
  console.log();
  
  // Placeholder pool addresses - user will need to fill these in
  const raydiumPools = {
    SOL_USDC: "PLACEHOLDER_SOL_USDC_POOL_ADDRESS",
    RAY_USDC: "PLACEHOLDER_RAY_USDC_POOL_ADDRESS",
    BONK_SOL: "PLACEHOLDER_BONK_SOL_POOL_ADDRESS",
  };

  // Step 5: Create 15 bot wallets
  console.log("Step 5: Creating 15 bot wallets...");
  const bots: BotConfig[] = [];

  const tokenPairAssignments = [
    "SOL/USDC", "SOL/USDC", "SOL/USDC", "SOL/USDC", "SOL/USDC",  // Bots 1-5
    "RAY/USDC", "RAY/USDC", "RAY/USDC", "RAY/USDC", "RAY/USDC",  // Bots 6-10
    "BONK/SOL", "BONK/SOL", "BONK/SOL", "BONK/SOL", "BONK/SOL"  // Bots 11-15
  ];

  for (let i = 0; i < 15; i++) {
    const botKeypair = Keypair.generate();
    
    // Airdrop SOL for transaction fees
    console.log(`  Bot ${i + 1}: Requesting airdrop...`);
    const botAirdrop = await connection.requestAirdrop(
      botKeypair.publicKey,
      10 * LAMPORTS_PER_SOL
    );
    await connection.confirmTransaction(botAirdrop);

    // Create token accounts
    const botSolAccount = await getOrCreateAssociatedTokenAccount(
      connection,
      liquidityProvider,
      solMint,
      botKeypair.publicKey
    );

    const botUsdcAccount = await getOrCreateAssociatedTokenAccount(
      connection,
      liquidityProvider,
      usdcMint,
      botKeypair.publicKey
    );

    const botRayAccount = await getOrCreateAssociatedTokenAccount(
      connection,
      liquidityProvider,
      rayMint,
      botKeypair.publicKey
    );

    const botBonkAccount = await getOrCreateAssociatedTokenAccount(
      connection,
      liquidityProvider,
      bonkMint,
      botKeypair.publicKey
    );

    // Fund bot with starting capital
    // 10,000 devSOL
    await mintTo(
      connection,
      liquidityProvider,
      solMint,
      botSolAccount.address,
      liquidityProvider,
      10_000 * 1e9
    );

    // 2,000,000 USDC
    await mintTo(
      connection,
      liquidityProvider,
      usdcMint,
      botUsdcAccount.address,
      liquidityProvider,
      2_000_000 * 1e6
    );

    // 50,000 RAY
    await mintTo(
      connection,
      liquidityProvider,
      rayMint,
      botRayAccount.address,
      liquidityProvider,
      50_000 * 1e6
    );

    // 10,000,000 BONK
    await mintTo(
      connection,
      liquidityProvider,
      bonkMint,
      botBonkAccount.address,
      liquidityProvider,
      10_000_000 * 1e5
    );

    bots.push({
      keypair: Array.from(botKeypair.secretKey),
      publicKey: botKeypair.publicKey.toBase58(),
      tokenPair: tokenPairAssignments[i],
      solAccount: botSolAccount.address.toBase58(),
      usdcAccount: botUsdcAccount.address.toBase58(),
      rayAccount: botRayAccount.address.toBase58(),
      bonkAccount: botBonkAccount.address.toBase58(),
    });

    console.log(`  ✓ Bot ${i + 1} (${tokenPairAssignments[i]}): ${botKeypair.publicKey.toBase58()}`);
  }
  console.log();

  // Step 6: Save configuration
  console.log("Step 6: Saving configuration...");
  
  const config: Config = {
    network: DEVNET_RPC,
    programId: "YOUR_DEPLOYED_PROGRAM_ID", // User will fill this after deploying
    tokens: {
      USDC: usdcMint.toBase58(),
      SOL: solMint.toBase58(),
      RAY: rayMint.toBase58(),
      BONK: bonkMint.toBase58(),
    },
    raydiumPools,
    bots,
    liquidityProvider: {
      keypair: Array.from(liquidityProvider.secretKey),
      publicKey: liquidityProvider.publicKey.toBase58(),
    },
  };

  fs.writeFileSync(
    "./testing/config.json",
    JSON.stringify(config, null, 2)
  );
  console.log("  ✓ Configuration saved to ./testing/config.json");
  console.log();

  // Summary
  console.log("=".repeat(60));
  console.log("SETUP COMPLETE");
  console.log("=".repeat(60));
  console.log();
  console.log("Next steps:");
  console.log("1. Create 3 Raydium pools on devnet (see instructions above)");
  console.log("2. Update config.json with pool addresses");
  console.log("3. Deploy your batch auction program:");
  console.log("   anchor deploy --provider.cluster devnet");
  console.log("4. Update config.json with your program ID");
  console.log("5. Run tests: npm run test:devnet");
  console.log();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });

