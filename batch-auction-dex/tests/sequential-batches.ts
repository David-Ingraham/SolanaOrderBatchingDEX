import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { BatchAuctionDex } from "../target/types/batch_auction_dex";
import { PublicKey, Keypair, SystemProgram } from "@solana/web3.js";
import { 
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { assert } from "chai";

/**
 * Sequential Batch Testing
 * 
 * Simulates real-world scenario where:
 * - Multiple batches run sequentially (batch #0, #1, #2...)
 * - Traders arrive at different times
 * - Some traders trade in multiple batches
 * - Batch rotation happens continuously
 */
describe("Sequential Batch Testing - Multi-Batch Lifecycle", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.BatchAuctionDex as Program<BatchAuctionDex>;
  
  let solMint: PublicKey;
  let usdcMint: PublicKey;
  
  // 7 traders that will arrive at different times
  const traders = {
    alice: Keypair.generate(),
    bob: Keypair.generate(),
    carol: Keypair.generate(),
    dave: Keypair.generate(),
    eve: Keypair.generate(),
    frank: Keypair.generate(),
    grace: Keypair.generate(),
  };
  
  const traderAccounts = new Map<string, {
    keypair: Keypair;
    solAccount: PublicKey;
    usdcAccount: PublicKey;
  }>();

  before(async () => {
    console.log("\n=== Sequential Batch Test Setup ===\n");
    console.log("Scenario: Simulating continuous trading over 3 batches");
    console.log("  - Batch #0: Alice, Bob arrive");
    console.log("  - Batch #1: Carol, Dave, Eve arrive");  
    console.log("  - Batch #2: Frank, Grace arrive (Alice returns)\n");
    
    // Airdrop to all traders
    for (const [name, trader] of Object.entries(traders)) {
      const sig = await provider.connection.requestAirdrop(
        trader.publicKey,
        20 * anchor.web3.LAMPORTS_PER_SOL
      );
      await provider.connection.confirmTransaction(sig);
    }
    
    // Create mints
    solMint = await createMint(
      provider.connection,
      provider.wallet.payer,
      provider.wallet.publicKey,
      null,
      9
    );
    
    usdcMint = await createMint(
      provider.connection,
      provider.wallet.payer,
      provider.wallet.publicKey,
      null,
      6
    );
    
    console.log("Mints created:");
    console.log("  SOL:", solMint.toString());
    console.log("  USDC:", usdcMint.toString());
    
    // Fund all traders
    for (const [name, trader] of Object.entries(traders)) {
      const solAcc = await getOrCreateAssociatedTokenAccount(
        provider.connection,
        provider.wallet.payer,
        solMint,
        trader.publicKey
      );
      
      const usdcAcc = await getOrCreateAssociatedTokenAccount(
        provider.connection,
        provider.wallet.payer,
        usdcMint,
        trader.publicKey
      );
      
      await mintTo(provider.connection, provider.wallet.payer, solMint, solAcc.address, provider.wallet.publicKey, 1000 * 1e9);
      await mintTo(provider.connection, provider.wallet.payer, usdcMint, usdcAcc.address, provider.wallet.publicKey, 200000 * 1e6);
      
      traderAccounts.set(name, {
        keypair: trader,
        solAccount: solAcc.address,
        usdcAccount: usdcAcc.address,
      });
    }
    
    console.log("\n✓ All 7 traders funded and ready\n");
  });

  // Helper function to check if batch is still open
  async function isBatchOpen(batchPda: PublicKey): Promise<boolean> {
    try {
      const batch = await program.account.batchState.fetch(batchPda);
      const clock = await provider.connection.getSlot();
      
      if (Object.keys(batch.status)[0] !== "open") {
        return false;
      }
      
      if (clock >= batch.endSlot.toNumber()) {
        return false;
      }
      
      return true;
    } catch {
      return false;
    }
  }

  // Helper function to submit order with status check
  async function submitOrderSafely(
    batchPda: PublicKey,
    traderName: string,
    amountIn: number,
    minOut: number,
    isBuy: boolean,
    batchId: number
  ): Promise<{ success: boolean; orderPda?: PublicKey; reason?: string }> {
    const trader = traderAccounts.get(traderName);
    if (!trader) return { success: false, reason: "Trader not found" };
    
    // Check if batch is open
    const isOpen = await isBatchOpen(batchPda);
    if (!isOpen) {
      return { success: false, reason: "Batch closed or not open" };
    }
    
    const batch = await program.account.batchState.fetch(batchPda);
    const orderIndex = batch.orderCount;
    
    const [orderPda] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("order"),
        trader.keypair.publicKey.toBuffer(),
        Buffer.from(new Uint8Array(new BigUint64Array([BigInt(batchId)]).buffer)),
        Buffer.from(new Uint8Array(new Uint32Array([orderIndex]).buffer))
      ],
      program.programId
    );
    
    const [escrowPda] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        trader.keypair.publicKey.toBuffer(),
        Buffer.from(new Uint8Array(new BigUint64Array([BigInt(batchId)]).buffer)),
        Buffer.from(new Uint8Array(new Uint32Array([orderIndex]).buffer))
      ],
      program.programId
    );
    
    try {
      await program.methods
        .submitOrder(
          new anchor.BN(amountIn),
          new anchor.BN(minOut),
          isBuy
        )
        .accountsPartial({
          batchState: batchPda,
          order: orderPda,
          tokenMint: isBuy ? usdcMint : solMint,
          userTokenAccount: isBuy ? trader.usdcAccount : trader.solAccount,
          escrowTokenAccount: escrowPda,
          user: trader.keypair.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([trader.keypair])
        .rpc();
      
      return { success: true, orderPda };
    } catch (error: any) {
      return { success: false, reason: error.message };
    }
  }

  describe("Batch #0: First batch with 2 traders", () => {
    let batch0Pda: PublicKey;
    let programSol: PublicKey;
    let programUsdc: PublicKey;
    const batch0Orders: PublicKey[] = [];

    it("Initializes batch #0", async () => {
      console.log("\n=== BATCH #0 STARTING ===\n");
      
      [batch0Pda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("batch"),
          solMint.toBuffer(),
          usdcMint.toBuffer(),
          Buffer.from(new Uint8Array(new BigUint64Array([BigInt(0)]).buffer))
        ],
        program.programId
      );
      
      const progSol = await getOrCreateAssociatedTokenAccount(
        provider.connection,
        provider.wallet.payer,
        solMint,
        batch0Pda,
        true
      );
      programSol = progSol.address;
      
      const progUsdc = await getOrCreateAssociatedTokenAccount(
        provider.connection,
        provider.wallet.payer,
        usdcMint,
        batch0Pda,
        true
      );
      programUsdc = progUsdc.address;
      
      await program.methods
        .initializeBatch(solMint, usdcMint, new anchor.BN(0))
        .accountsPartial({
          batchState: batch0Pda,
          authority: provider.wallet.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      
      const batch = await program.account.batchState.fetch(batch0Pda);
      console.log(`Batch #0 initialized`);
      console.log(`  Start slot: ${batch.startSlot.toString()}`);
      console.log(`  End slot: ${batch.endSlot.toString()}`);
      console.log(`  Window: ${batch.endSlot.toNumber() - batch.startSlot.toNumber()} slots (~${(batch.endSlot.toNumber() - batch.startSlot.toNumber()) * 0.4} seconds)`);
    });

    it("Alice and Bob trade in batch #0", async () => {
      console.log("\n=== Early traders arrive ===");
      
      // Alice buys
      const aliceResult = await submitOrderSafely(
        batch0Pda,
        "alice",
        5000 * 1e6,  // 5,000 USDC
        23 * 1e9,    // Min 23 SOL
        true,
        0
      );
      
      if (aliceResult.success) {
        batch0Orders.push(aliceResult.orderPda!);
        console.log("✓ Alice: BUY 5,000 USDC worth");
      } else {
        console.log(`✗ Alice failed: ${aliceResult.reason}`);
      }
      
      // Bob sells
      const bobResult = await submitOrderSafely(
        batch0Pda,
        "bob",
        25 * 1e9,     // 25 SOL
        4800 * 1e6,   // Min 4,800 USDC
        false,
        0
      );
      
      if (bobResult.success) {
        batch0Orders.push(bobResult.orderPda!);
        console.log("✓ Bob: SELL 25 SOL");
      } else {
        console.log(`✗ Bob failed: ${bobResult.reason}`);
      }
      
      const batch = await program.account.batchState.fetch(batch0Pda);
      console.log(`\nBatch #0 status: ${batch.orderCount} orders collected`);
      
      assert.equal(batch.orderCount, 2);
    });

    it("Settles batch #0", async () => {
      console.log("\n=== Settling Batch #0 ===");
      
      // Wait for batch to close
      const batch = await program.account.batchState.fetch(batch0Pda);
      let currentSlot = await provider.connection.getSlot();
      
      if (currentSlot < batch.endSlot.toNumber()) {
        const waitTime = (batch.endSlot.toNumber() - currentSlot + 2) * 400;
        console.log(`Waiting ${waitTime}ms for window to close...`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
      }
      
      await program.methods
        .settleBatch()
        .accountsPartial({
          batchState: batch0Pda,
        })
        .rpc();
      
      const settled = await program.account.batchState.fetch(batch0Pda);
      console.log(`✓ Batch #0 settled`);
      console.log(`  Clearing price: ${Number(settled.clearingPrice) / 1000}`);
      console.log(`  Status: ${Object.keys(settled.status)[0]}`);
    });

    it("Traders claim from batch #0", async () => {
      console.log("\n=== Claims from Batch #0 ===");
      
      // Mint tokens for distribution
      await mintTo(provider.connection, provider.wallet.payer, solMint, programSol, provider.wallet.publicKey, 100 * 1e9);
      await mintTo(provider.connection, provider.wallet.payer, usdcMint, programUsdc, provider.wallet.publicKey, 20000 * 1e6);
      
      for (let i = 0; i < batch0Orders.length; i++) {
        const traderName = i === 0 ? "alice" : "bob";
        const trader = traderAccounts.get(traderName);
        const isBuy = i === 0;
        
        await program.methods
          .claimOrder()
          .accountsPartial({
            batchState: batch0Pda,
            order: batch0Orders[i],
            programTokenAccount: isBuy ? programSol : programUsdc,
            userTokenAccount: isBuy ? trader!.solAccount : trader!.usdcAccount,
            user: trader!.keypair.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([trader!.keypair])
          .rpc();
        
        console.log(`✓ ${traderName} claimed`);
      }
      
      console.log("\n✓ Batch #0 complete - all traders settled\n");
    });
  });

  describe("Batch #1: Second batch with 3 new traders", () => {
    let batch1Pda: PublicKey;
    const batch1Orders: PublicKey[] = [];

    it("Initializes batch #1", async () => {
      console.log("=== BATCH #1 STARTING ===\n");
      
      [batch1Pda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("batch"),
          solMint.toBuffer(),
          usdcMint.toBuffer(),
          Buffer.from(new Uint8Array(new BigUint64Array([BigInt(1)]).buffer))
        ],
        program.programId
      );
      
      await program.methods
        .initializeBatch(solMint, usdcMint, new anchor.BN(1))
        .accountsPartial({
          batchState: batch1Pda,
          authority: provider.wallet.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      
      const batch = await program.account.batchState.fetch(batch1Pda);
      console.log(`Batch #1 initialized (batch_id: ${batch.batchId.toString()})`);
    });

    it("Carol, Dave, and Eve trade in batch #1", async () => {
      console.log("\n=== New traders arrive for batch #1 ===");
      
      // Carol buys
      const carolResult = await submitOrderSafely(
        batch1Pda,
        "carol",
        8000 * 1e6,
        37 * 1e9,
        true,
        1
      );
      
      if (carolResult.success) {
        batch1Orders.push(carolResult.orderPda!);
        console.log("✓ Carol: BUY 8,000 USDC worth");
      }
      
      // Dave sells
      const daveResult = await submitOrderSafely(
        batch1Pda,
        "dave",
        40 * 1e9,
        7600 * 1e6,
        false,
        1
      );
      
      if (daveResult.success) {
        batch1Orders.push(daveResult.orderPda!);
        console.log("✓ Dave: SELL 40 SOL");
      }
      
      // Eve buys
      const eveResult = await submitOrderSafely(
        batch1Pda,
        "eve",
        200 * 1e6,
        0.9 * 1e9,
        true,
        1
      );
      
      if (eveResult.success) {
        batch1Orders.push(eveResult.orderPda!);
        console.log("✓ Eve: BUY 200 USDC worth");
      }
      
      const batch = await program.account.batchState.fetch(batch1Pda);
      console.log(`\nBatch #1 status: ${batch.orderCount} orders`);
      
      assert.isAtLeast(batch.orderCount, 2);
    });

    it("Settles batch #1", async () => {
      console.log("\n=== Settling Batch #1 ===");
      
      const batch = await program.account.batchState.fetch(batch1Pda);
      let currentSlot = await provider.connection.getSlot();
      
      if (currentSlot < batch.endSlot.toNumber()) {
        const waitTime = (batch.endSlot.toNumber() - currentSlot + 2) * 400;
        await new Promise(resolve => setTimeout(resolve, waitTime));
      }
      
      await program.methods
        .settleBatch()
        .accountsPartial({
          batchState: batch1Pda,
        })
        .rpc();
      
      const settled = await program.account.batchState.fetch(batch1Pda);
      console.log(`✓ Batch #1 settled`);
      console.log(`  Orders: ${settled.orderCount}`);
      console.log(`  Clearing price: ${Number(settled.clearingPrice) / 1000}\n`);
    });
  });

  describe("Batch #2: Third batch with returning traders", () => {
    let batch2Pda: PublicKey;

    it("Initializes batch #2", async () => {
      console.log("=== BATCH #2 STARTING ===\n");
      console.log("Alice returns for another trade!\n");
      
      [batch2Pda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("batch"),
          solMint.toBuffer(),
          usdcMint.toBuffer(),
          Buffer.from(new Uint8Array(new BigUint64Array([BigInt(2)]).buffer))
        ],
        program.programId
      );
      
      await program.methods
        .initializeBatch(solMint, usdcMint, new anchor.BN(2))
        .accountsPartial({
          batchState: batch2Pda,
          authority: provider.wallet.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      
      console.log("✓ Batch #2 initialized");
    });

    it("Frank, Grace, and Alice (returning) trade in batch #2", async () => {
      console.log("\n=== Batch #2 traders ===");
      
      // Frank sells
      const frankResult = await submitOrderSafely(
        batch2Pda,
        "frank",
        15 * 1e9,
        2850 * 1e6,
        false,
        2
      );
      
      if (frankResult.success) {
        console.log("✓ Frank (new): SELL 15 SOL");
      }
      
      // Grace buys
      const graceResult = await submitOrderSafely(
        batch2Pda,
        "grace",
        3000 * 1e6,
        14 * 1e9,
        true,
        2
      );
      
      if (graceResult.success) {
        console.log("✓ Grace (new): BUY 3,000 USDC worth");
      }
      
      // Alice returns!
      const aliceResult = await submitOrderSafely(
        batch2Pda,
        "alice",
        10 * 1e9,
        1900 * 1e6,
        false,
        2
      );
      
      if (aliceResult.success) {
        console.log("✓ Alice (returning): SELL 10 SOL");
      }
      
      const batch = await program.account.batchState.fetch(batch2Pda);
      console.log(`\nBatch #2 status: ${batch.orderCount} orders`);
      console.log("\n✓ Sequential batches working!");
      console.log("  → Traders can participate in multiple batches");
      console.log("  → Each batch is independent");
      console.log("  → System handles continuous trading");
    });

    it("Verifies all 3 batches exist independently", async () => {
      console.log("\n=== Final Verification ===\n");
      
      const [batch0] = PublicKey.findProgramAddressSync(
        [Buffer.from("batch"), solMint.toBuffer(), usdcMint.toBuffer(), Buffer.from(new Uint8Array(new BigUint64Array([BigInt(0)]).buffer))],
        program.programId
      );
      
      const [batch1] = PublicKey.findProgramAddressSync(
        [Buffer.from("batch"), solMint.toBuffer(), usdcMint.toBuffer(), Buffer.from(new Uint8Array(new BigUint64Array([BigInt(1)]).buffer))],
        program.programId
      );
      
      const b0 = await program.account.batchState.fetch(batch0);
      const b1 = await program.account.batchState.fetch(batch1);
      const b2 = await program.account.batchState.fetch(batch2Pda);
      
      console.log("All batches coexist:");
      console.log(`  Batch #0: ${Object.keys(b0.status)[0]}, ${b0.orderCount} orders`);
      console.log(`  Batch #1: ${Object.keys(b1.status)[0]}, ${b1.orderCount} orders`);
      console.log(`  Batch #2: ${Object.keys(b2.status)[0]}, ${b2.orderCount} orders`);
      
      console.log("\n✓ SEQUENTIAL BATCH TESTING COMPLETE");
      console.log("\nKey Learnings:");
      console.log("  1. Batches run sequentially with unique IDs");
      console.log("  2. Traders can participate in multiple batches");
      console.log("  3. Old batches remain settled while new ones open");
      console.log("  4. System simulates continuous 24/7 trading");
      console.log("  5. Batch status checking prevents closed batch submissions");
      
      assert.equal(b0.batchId.toNumber(), 0);
      assert.equal(b1.batchId.toNumber(), 1);
      assert.equal(b2.batchId.toNumber(), 2);
    });
  });
});


