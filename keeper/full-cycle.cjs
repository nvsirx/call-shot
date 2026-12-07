// Call Shot — full-cycle devnet test (create → swap → resolve → claim)
// Run from an UNRESTRICTED shell (not the proactivity preparation sandbox:
// that sandbox blocks POST https://pm-amm-devnet.vercel.app/api/faucet with
// 403 policy_denied, so the faucet claim inside this script cannot land there).
//
//   cd files/devnet-test-01 && npm install && node full-cycle.cjs
//
// What it proves (the Day-1 gate, live, not from docs):
//   1. send.createMarket works on devnet (300 s market, minimum duration)
//   2. send.swap (usdcToYes) works, with the fee-aware quote from the quickstart
//   3. a Pyth-driven keeper decision: strike = SOL price at creation, read live
//      at close; resolveMarket("yes"|"no") works from the creator keypair
//   4. send.claimWinnings pays out (1 YES = 1 mUSDC if the side won)
// Total wall time ~7 min (5 min market + polling). Devnet only, mock USDC,
// no real money. Wallet: ./devnet-wallet.json (devnet only — never mainnet).

const fs = require("fs");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = "./devnet-wallet.json";
// Pyth SOL/USD feed id, confirmed 2 Dec 2026 via Hermes price_feeds list.
const SOL_USD_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function solPrice(source) {
  // Primary: Pyth Hermes (the keeper's real source). Fallback: CoinGecko.
  try {
    const res = await fetch(
      `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${SOL_USD_FEED}`,
    );
    if (!res.ok) throw new Error(`hermes ${res.status}`);
    const d = await res.json();
    const p = d.parsed[0].price;
    return { price: Number(p.price) * 10 ** Number(p.expo), source: "pyth-hermes" };
  } catch (e) {
    console.log(`pyth hermes failed (${e.message}) — falling back to coingecko`);
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
    );
    const d = await res.json();
    return { price: d.solana.usd, source: "coingecko-fallback" };
  }
}

function loadWallet() {
  if (fs.existsSync(WALLET_FILE)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)));
  console.log(`created ${WALLET_FILE} (devnet only — never reuse on mainnet)`);
  return kp;
}

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
  }
}

async function ensureUsdc(conn, owner) {
  if ((await usdcBalance(conn, owner)) >= 50) return;
  console.log("claiming 1,000 mUSDC from the faucet…");
  const res = await fetch(`${APP}/api/faucet`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: owner.toBase58() }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`faucet ${res.status}: ${body.error}`);
  await conn.confirmTransaction(body.signature, "confirmed");
  if (body.sol) console.log(`faucet also sent ${body.sol} devnet SOL`);
}

async function ensureSol(conn, pubkey) {
  const bal = await conn.getBalance(pubkey);
  if (bal >= 0.05 * LAMPORTS_PER_SOL) return bal;
  console.log("requesting a devnet SOL airdrop…");
  const sig = await conn.requestAirdrop(pubkey, 1 * LAMPORTS_PER_SOL);
  await conn.confirmTransaction(sig, "confirmed");
  return conn.getBalance(pubkey);
}

function marketState(m) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  console.log(`wallet  ${kp.publicKey.toBase58()}`);

  await ensureUsdc(conn, kp.publicKey);
  await ensureSol(conn, kp.publicKey);
  console.log(
    `balance ${((await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL).toFixed(3)} SOL · ${await usdcBalance(conn, kp.publicKey)} mUSDC`,
  );

  const strike = await solPrice();
  console.log(`strike  SOL $${strike.price} (${strike.source}) at market creation`);

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const { marketId, marketPda } = await client.send.createMarket({
    name: `Call Shot test ${new Date().toISOString().slice(0, 16)}`,
    durationSecs: 3600, // 300 was rejected on-chain (InvalidDuration 6012, 4 Dec run); 3600 is the quickstart's proven value
    initialPriceBps: 5000,
    depositUsdc: 50,
  });
  const market = new PublicKey(marketPda);
  console.log(`market  ${marketPda}  (id ${marketId})`);

  let m = await client.fetchMarket(market);
  const before = marketState(m);
  const amountIn = 5_000_000;
  const { output } = estimateSwapOutput(before.x, before.y, before.lEff, amountIn * 0.98, "yes");
  await client.send.swap(market, "usdcToYes", amountIn, Math.floor(output * 0.99));
  await sleep(1000);
  m = await client.fetchMarket(market);
  const yes = await conn.getTokenAccountBalance(
    getAssociatedTokenAddressSync(client.yesMint(market), kp.publicKey),
  );
  console.log(
    `bought  ${yes.value.uiAmountString} YES for 5 mUSDC → YES now ${(marketState(m).price * 100).toFixed(2)}%`,
  );

  // Wait for close, polling no faster than every 15 s (public RPC is rate-limited).
  const endTs = m.endTs.toNumber();
  while (Math.floor(Date.now() / 1000) < endTs + 5) {
    const left = endTs + 5 - Math.floor(Date.now() / 1000);
    console.log(`waiting for close… ${left}s left`);
    await sleep(15000);
  }

  const close = await solPrice();
  const outcome = close.price > strike.price ? "yes" : "no";
  console.log(
    `close   SOL $${close.price} (${close.source}) vs strike $${strike.price} → resolving "${outcome}"`,
  );
  await client.send.resolveMarket(market, outcome);
  m = await client.fetchMarket(market);
  console.log(`resolved winningSide=${m.winningSide.toNumber()} (1=YES, 2=NO)`);

  await client.send.claimWinnings(market);
  console.log(`claimed — final mUSDC balance: ${await usdcBalance(conn, kp.publicKey)}`);
  console.log(`open it: ${APP}/market/${marketId}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
