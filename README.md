# GenLayer Swap Portal — Smart Contracts

A full AMM (Automated Market Maker) swap protocol built as GenLayer Intelligent Contracts.

## Architecture

```
contracts/
├── ERC20Token.py       ← Standard token (deploy one per token: USDT, USDC, WETH, GEN)
├── LiquidityPool.py    ← x*y=k AMM pool (deploy one per trading pair)
└── SwapRouter.py       ← Main entry point — routes swaps across pools

scripts/
└── deploy.mjs          ← Full deployment script (tokens → pools → router → liquidity)

tests/
└── test_swap.py        ← Pytest test suite for all contracts
```

## How it works

```
User → SwapRouter → LiquidityPool(s) → User receives token_out
          ↑ pulls token_in     ↑ x*y=k math
```

1. **ERC20Token** — standard fungible token with mint/burn/approve/transferFrom
2. **LiquidityPool** — constant-product AMM, one per pair. LP providers earn fees
3. **SwapRouter** — registry of pools + routing logic for single and multi-hop swaps

## Token pairs (pools)

| Pair       | Fee   | Use case        |
|------------|-------|-----------------|
| USDT/USDC  | 0.05% | Stable-stable   |
| USDT/WETH  | 0.3%  | Standard        |
| USDC/WETH  | 0.3%  | Standard        |
| WETH/GEN   | 0.3%  | Native token    |
| USDT/GEN   | 0.3%  | Native token    |

## Setup

### 1. Install dependencies

```bash
npm install genlayer-js
pip install genlayer-test
```

### 2. Configure environment

```bash
export DEPLOYER_PRIVATE_KEY=0xyour_private_key_here
```

Get testnet tokens from the GenLayer faucet:
https://studio.genlayer.com (use the faucet in GenLayer Studio)

### 3. Deploy everything

```bash
node scripts/deploy.mjs
```

This will:
- Deploy 4 token contracts (USDT, USDC, WETH, GEN)
- Deploy the SwapRouter
- Deploy 5 liquidity pools
- Register all pools in the router
- Seed initial liquidity into each pool
- Save all addresses to `deployed-addresses.json`

### 4. Run tests

```bash
# Against localnet (fastest)
genlayer network localnet
pytest tests/test_swap.py -v

# Against testnet
genlayer network testnet-asimov
pytest tests/test_swap.py -v
```

## Interacting with deployed contracts

```js
import { createClient } from "genlayer-js";
import { testnetAsimov } from "genlayer-js/chains";
import addresses from "./deployed-addresses.json" assert { type: "json" };

const client = createClient({ chain: testnetAsimov, account: yourAccount });

// Approve router to spend your USDT
await client.writeContract({
  address: addresses.contracts.USDT,
  functionName: "approve",
  args: [addresses.contracts.ROUTER, amountIn],
});

// Swap 100 USDT → WETH
await client.writeContract({
  address: addresses.contracts.ROUTER,
  functionName: "swap_exact_tokens_for_tokens",
  args: [
    amountIn,          // 100_000_000n (100 USDT, 6 decimals)
    minAmountOut,      // from quote
    [addresses.contracts.USDT, addresses.contracts.WETH],
    recipientAddress,
    deadline,          // Date.now() + 300_000 (5 min)
  ],
});
```

## Next steps

1. Deploy contracts → get addresses in `deployed-addresses.json`
2. Wire frontend to use the router address
3. Add MetaMask / WalletConnect integration via genlayer-js
4. Add price oracle feeds for live token prices
