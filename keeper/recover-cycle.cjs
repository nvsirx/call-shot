// Call Shot — recovery for the 4 Dec 2026 full-cycle run.
// The createMarket tx (3F4zmV73…rv7FJ) FINALIZED on-chain, but the script's
// websocket confirmation failed in this environment (EPROTO on wss), so the
// script exited before the swap. This script: finds the market among the
// tx's writable accounts, buys YES, waits for close, resolves as authority
// (strike $66.26, CoinGecko read at creation in run5), claims, prints balance.
// All sends confirm by HTTP polling (getSignatureStatuses) — no websockets.

const fs = require("fs");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");

const RPC = "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = "./devnet-wallet.json";
const SOL_USD_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const STRIKE = 66.26; // CoinGecko SOL/USD at market creation (run5, 4 Dec 2026)
const CANDIDATES = [
  "5sqzG3auP7KvmUod5epyeeZ1xcvzgeVGfQE9LeAwyuzx",
  "69rVDYfPLemNXVcXMuVf8vHbv57GiR8oPcFzSs5HRDiv",
  "6c46cMCdatgauxaeMQNCBk6PJHfd4QTJw2u4hg8XkbFV",
  "7kLQgbhGeRGJhvYvZWiTLJafaszz7HbHtXZ89GaUK8Fv",
  "7wLJ1zWJki8uJSEm2jeXWupegTJX81rSYsBbdzXP4UDg",
  "8jkV6HzA13GmWWNXrDZEQpHrbJoRnCg1UnhPMfRQ8EcF",
  "D9ob9q4Aewp6koyrwbZr77DifbfziraY2uv53bCmKG36",
  "G3iW2VmMHNrDyPXz9Wk8P2xEtVR721wHFarHZnCjnCRL",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function solPrice() {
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

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
  }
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
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))),
  );
  console.log(`wallet  ${kp.publicKey.toBase58()}`);

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  // Replace websocket confirmation with HTTP polling.
  provider.sendAndConfirm = async (tx, signers = [], opts = {}) => {
    tx.feePayer = kp.publicKey;
    const { blockhash } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.sign(kp, ...signers);
    const raw = tx.serialize();
    const sig = await conn.sendRawTransaction(raw, { preflightCommitment: "confirmed" });
    for (let i = 0; i < 40; i++) {
      const st = (await conn.getSignatureStatuses([sig])).value[0];
      if (st) {
        if (st.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(st.err)}`);
        if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
          return sig;
        }
      }
      await sleep(3000);
    }
    throw new Error(`tx ${sig} not confirmed in time (HTTP polling)`);
  };

  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  let market = null;
  let m = null;
  for (const c of CANDIDATES) {
    try {
      const f = await client.fetchMarket(new PublicKey(c));
      if (f && f.endTs) {
        market = new PublicKey(c);
        m = f;
        break;
      }
    } catch {
      /* not the market account */
    }
  }
  if (!market) throw new Error("market account not found among tx accounts");
  console.log(`market  ${market.toBase58()}  endTs=${m.endTs.toNumber()} (${new Date(m.endTs.toNumber() * 1000).toISOString()})`);
  if (m.marketId !== undefined) console.log(`marketId ${m.marketId.toString ? m.marketId.toString() : m.marketId}`);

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

  const endTs = m.endTs.toNumber();
  while (Math.floor(Date.now() / 1000) < endTs + 5) {
    const left = endTs + 5 - Math.floor(Date.now() / 1000);
    console.log(`waiting for close… ${left}s left`);
    await sleep(Math.min(left * 1000, 60000));
  }

  const close = await solPrice();
  const outcome = close.price > STRIKE ? "yes" : "no";
  console.log(
    `close   SOL $${close.price} (${close.source}) vs strike $${STRIKE} → resolving "${outcome}"`,
  );
  await client.send.resolveMarket(market, outcome);
  m = await client.fetchMarket(market);
  console.log(`resolved winningSide=${m.winningSide.toNumber()} (1=YES, 2=NO)`);

  await client.send.claimWinnings(market);
  console.log(`claimed — final mUSDC balance: ${await usdcBalance(conn, kp.publicKey)}`);
  console.log(`market PDA: ${market.toBase58()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
