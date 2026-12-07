# Call Shot — price-call prediction markets on the PREDICT pm-AMM

Call Shot automatically creates SOL / BTC / ETH price-call YES/NO markets
("Will SOL close above $X at 6pm?") on the PREDICT pm-AMM. Anyone can trade
YES or NO after launch; at market close Call Shot's keeper reads the Pyth
price and settles the market, and winners claim payouts from a positions
screen with a leaderboard.

Built for the Solana Perps & Prediction Markets hackathon
(hackathons.solana.com). The pm-AMM is the core of the app, not a side
feature: markets are created, priced, traded and settled through it.

## What works right now (verified live on devnet, 4 Dec 2026)

Full cycle ran end to end on Solana devnet:

- Market created, 9.51 YES bought for 5 mUSDC (YES moved to 53%)
- Keeper read SOL at $66.12 against the $66.26 strike and resolved NO
- Claim executed

The test position lost by 14 cents — the machine works; that trade didn't.
A 76-second demo video cut from that exact live run shows the real numbers
on screen.

## Honest limits

- The chain rejects 5-minute markets; the working minimum is 1 hour.
- The sample UI labels its prices as sample prices where the live Pyth feed
  is unreachable from the build machine; it auto-switches to live where the
  feed is reachable.
- Traction so far is devnet test trades only — no mainnet users yet.
- Settlement is by Call Shot's own keeper reading Pyth at close, not by an
  on-chain oracle: PREDICT's docs say resolution is manual by the market
  creator, so the keeper is the honest implementation of that.

## Layout

- `app/index.html` — the demo app (markets, trade view, positions, claim).
  Open it in a browser; no build step. It fetches live prices from Pyth
  Hermes where reachable and falls back to clearly labelled sample prices.
- `keeper/` — the Node scripts that ran the live devnet cycle
  (`full-cycle.cjs` = create → buy → wait → settle → claim).
  Devnet only, mock money only. `npm install` then `node full-cycle.cjs`.
  The devnet wallet file (`devnet-wallet.json`) is git-ignored and is
  never committed.

## Why the pm-AMM

Outcome-token AMM pricing fits short yes/no price calls better than an
order book (no market-maker needed for each new market) and better than a
parimutuel pool (traders can exit before close).

## Licence

MIT — see `LICENSE`.
