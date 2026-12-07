# Call Shot — devnet test 01 (2 Dec 2026, ~12:10 WAT)

## Result: BLOCKED at the faucet — by this run's sandbox, not by the design

- Official quickstart (`index.cjs`, fetched from predict-pm-amm.dev) runs:
  deps install clean (81 packages), SDK imports resolve, fresh devnet wallet
  created: `GvverJuLvxSNZu6bunq2mZWZsJ7FWi2jx62PPVJEY8Bb` (key in
  `./devnet-wallet.json`, mode 600, devnet only).
- It stops at the faucet claim: `POST https://pm-amm-devnet.vercel.app/api/faucet`
  returns **403 `policy_denied`** — the response body names the rule:
  `{"detail":"proactivity_read_only_preparation","error":"policy_denied",
  "policy":"sentinel-policy","rule":"POST /api/faucet"}`. That is the
  preparation sandbox's egress policy, not the faucet refusing us (the wallet
  is brand new, never funded). The faucet itself was not proven down.
- Wallet holds **0 mUSDC, 0 SOL** — nothing was spent, nothing was created
  on-chain. No market exists yet from this test.

## What IS proven from this run

- Installed `@pm-amm/sdk` (from npm) contains `createMarket`, `swap`,
  `resolveMarket`, `claimWinnings` in its shipped type definitions
  (`node_modules/@pm-amm/sdk/dist/index.d.ts`) — the gate functions are real
  in the installed version, not just in the docs.
- Solana devnet RPC (`https://api.devnet.solana.com`) is reachable from here:
  the quickstart's token-balance read ran before the faucet step.
- Pyth SOL/USD feed id confirmed via Hermes price-feeds list (GET works):
  `ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d`.
  But Hermes live-price endpoints (`/v2/updates/price/latest` and the v1
  `latest_price_feeds`) return **401 unauthorized** from here, so the
  keeper's live price read is still unverified — `full-cycle.cjs` falls back
  to CoinGecko if Hermes fails, and logs which source decided the outcome.

## To finish the gate (delivery / unrestricted shell, ~7 min)

```
cd files/devnet-test-01 && node full-cycle.cjs
```

It claims the faucet, creates a 300 s market (minimum duration), buys YES
with 5 mUSDC, waits for close, reads SOL/USD, resolves as the market
authority, claims winnings and prints the final mUSDC balance. If the faucet
or Hermes still refuses there, that is a real finding about the kit, not the
sandbox — report the exact error back.

## Files

- `index.cjs` — PREDICT's official quickstart, unmodified (create + buy only)
- `full-cycle.cjs` — create → swap → wait → Pyth-read resolve → claim
- `devnet-wallet.json` — test wallet, mode 600, devnet only, never mainnet
- `package.json` / `package-lock.json` / `node_modules/` — installed 2 Dec
