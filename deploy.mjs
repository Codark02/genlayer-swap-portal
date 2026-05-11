// deploy.mjs
// GenLayer Swap Portal — Deployment Script
// Usage: node deploy.mjs
// Requires: npm install genlayer-js

import { createClient, createAccount } from "genlayer-js";
import { testnetAsimov } from "genlayer-js/chains";
import { readFileSync } from "fs";
import { TransactionStatus } from "genlayer-js/types";

// ─── CONFIG ────────────────────────────────────────────────────────────────────

const PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY;
if (!PRIVATE_KEY) throw new Error("Set DEPLOYER_PRIVATE_KEY in environment");

// Token configuration — amounts in smallest units (18 decimals)
const ONE_TOKEN = 10n ** 18n;

const TOKENS = [
  { name: "Tether USD",     symbol: "USDT", decimals: 6n,  supply: 100_000_000n * 10n ** 6n  },
  { name: "USD Coin",       symbol: "USDC", decimals: 6n,  supply: 100_000_000n * 10n ** 6n  },
  { name: "Wrapped Ether",  symbol: "WETH", decimals: 18n, supply: 50_000n * ONE_TOKEN        },
  { name: "GenLayer Token", symbol: "GEN",  decimals: 18n, supply: 500_000_000n * ONE_TOKEN   },
];

// Pool pairs: [tokenA_symbol, tokenB_symbol, fee_bps]
const POOLS = [
  ["USDT", "USDC", 5n],    // Stable pair — 0.05%
  ["USDT", "WETH", 30n],   // Standard — 0.3%
  ["USDC", "WETH", 30n],   // Standard — 0.3%
  ["WETH", "GEN",  30n],   // Standard — 0.3%
  ["USDT", "GEN",  30n],   // Standard — 0.3%
];

// Initial liquidity per pool [amount0, amount1]
// Adjust these to set your initial prices
const INITIAL_LIQUIDITY = {
  "USDT-USDC": [10_000n * 10n ** 6n,  10_000n * 10n ** 6n],      // 1:1
  "USDT-WETH": [3_378n * 10n ** 6n,   1n * ONE_TOKEN],            // 1 ETH = $3378
  "USDC-WETH": [3_378n * 10n ** 6n,   1n * ONE_TOKEN],
  "WETH-GEN":  [1n * ONE_TOKEN,        8_043n * ONE_TOKEN],        // 1 ETH = 8043 GEN
  "USDT-GEN":  [420n * 10n ** 6n,      1_000n * ONE_TOKEN],        // 1 GEN = $0.42
};

// ─── CLIENT ────────────────────────────────────────────────────────────────────

const account = createAccount(PRIVATE_KEY);
const client = createClient({
  chain: testnetAsimov,
  account,
});

// ─── HELPERS ───────────────────────────────────────────────────────────────────

async function deployContract(name, codePath, args = []) {
  console.log(`\n▶ Deploying ${name}...`);
  const code = readFileSync(codePath, "utf8");

  const txHash = await client.deployContract({ code, args, leaderOnly: false });
  console.log(`  TX: ${txHash}`);

  const receipt = await client.waitForTransactionReceipt({
    hash: txHash,
    status: TransactionStatus.ACCEPTED,
    retries: 60,
    interval: 5000,
  });

  const addr = receipt.data?.contract_address;
  console.log(`  ✓ ${name} deployed at: ${addr}`);
  return addr;
}

async function callWrite(label, contractAddr, method, args = []) {
  console.log(`  → ${label}`);
  const tx = await client.writeContract({
    address: contractAddr,
    functionName: method,
    args,
    value: 0n,
  });
  await client.waitForTransactionReceipt({
    hash: tx,
    status: TransactionStatus.ACCEPTED,
    retries: 30,
    interval: 4000,
  });
}

async function callRead(contractAddr, method, args = []) {
  return client.readContract({
    address: contractAddr,
    functionName: method,
    args,
  });
}

// ─── MAIN ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log("═══════════════════════════════════════");
  console.log("  GenLayer Swap Portal — Deployment");
  console.log("═══════════════════════════════════════");
  console.log(`  Deployer: ${account.address}`);
  console.log(`  Network:  GenLayer Testnet Asimov`);

  const deployerAddr = account.address;
  const addresses = {};

  // ── 1. Deploy Token Contracts ─────────────────────────────────────────────
  console.log("\n━━━ STEP 1: Token Contracts ━━━");
  for (const token of TOKENS) {
    const addr = await deployContract(
      `ERC20 — ${token.symbol}`,
      "./contracts/ERC20Token.py",
      [token.name, token.symbol, token.decimals, token.supply]
    );
    addresses[token.symbol] = addr;
  }

  // ── 2. Deploy Router ─────────────────────────────────────────────────────
  console.log("\n━━━ STEP 2: Swap Router ━━━");
  const routerAddr = await deployContract(
    "SwapRouter",
    "./contracts/SwapRouter.py",
    [deployerAddr]   // fee_recipient = deployer initially
  );
  addresses["ROUTER"] = routerAddr;

  // ── 3. Deploy Liquidity Pools ─────────────────────────────────────────────
  console.log("\n━━━ STEP 3: Liquidity Pools ━━━");
  for (const [symA, symB, feeBps] of POOLS) {
    const poolName = `Pool ${symA}/${symB}`;
    const addr = await deployContract(
      poolName,
      "./contracts/LiquidityPool.py",
      [addresses[symA], addresses[symB], feeBps]
    );
    const key = `POOL_${symA}_${symB}`;
    addresses[key] = addr;

    // Register pool in router
    await callWrite(
      `Register ${symA}/${symB} in router`,
      routerAddr,
      "register_pool",
      [addresses[symA], addresses[symB], addr]
    );
  }

  // ── 4. Seed Initial Liquidity ─────────────────────────────────────────────
  console.log("\n━━━ STEP 4: Seed Initial Liquidity ━━━");
  for (const [symA, symB] of POOLS) {
    const poolKey = `POOL_${symA}_${symB}`;
    const poolAddr = addresses[poolKey];
    const liqKey = `${symA}-${symB}`;
    const [amt0, amt1] = INITIAL_LIQUIDITY[liqKey] || [0n, 0n];

    if (amt0 === 0n) {
      console.log(`  ⚠ No initial liquidity configured for ${liqKey}, skipping`);
      continue;
    }

    console.log(`\n  Seeding ${symA}/${symB} pool...`);

    // Approve pool to pull token0
    await callWrite(
      `Approve pool for ${symA}`,
      addresses[symA],
      "approve",
      [poolAddr, amt0]
    );

    // Approve pool to pull token1
    await callWrite(
      `Approve pool for ${symB}`,
      addresses[symB],
      "approve",
      [poolAddr, amt1]
    );

    // Add liquidity
    await callWrite(
      `Add initial liquidity to ${symA}/${symB}`,
      poolAddr,
      "add_liquidity",
      [amt0, amt1, 0n, 0n]
    );

    const reserves = await callRead(poolAddr, "get_reserves");
    console.log(`  ✓ Reserves: ${JSON.stringify(reserves)}`);
  }

  // ── 5. Print Summary ─────────────────────────────────────────────────────
  console.log("\n\n═══════════════════════════════════════");
  console.log("  ✅ DEPLOYMENT COMPLETE");
  console.log("═══════════════════════════════════════");
  console.log("\nContract Addresses (save these!):\n");
  console.log(JSON.stringify(addresses, null, 2));

  // Write to file
  const output = {
    network: "testnet-asimov",
    deployer: deployerAddr,
    deployedAt: new Date().toISOString(),
    contracts: addresses,
  };

  const fs = await import("fs");
  fs.writeFileSync(
    "./deployed-addresses.json",
    JSON.stringify(output, null, 2)
  );
  console.log("\n✓ Addresses saved to deployed-addresses.json");
}

main().catch((err) => {
  console.error("\n✗ Deployment failed:", err);
  process.exit(1);
});
