// Finish the 4 Dec cycle: market 6c46cM… closed 13:45:48Z, unresolved.
// Keeper read now, resolve as authority vs strike $66.26, claim winnings.
const fs = require("fs");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const RPC = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const MARKET = new PublicKey("6c46cMCdatgauxaeMQNCBk6PJHfd4QTJw2u4hg8XkbFV");
const STRIKE = 66.26;
const SOL_USD_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function solPrice() {
  try {
    const res = await fetch(`https://hermes.pyth.network/v2/updates/price/latest?ids[]=${SOL_USD_FEED}`);
    if (!res.ok) throw new Error(`hermes ${res.status}`);
    const d = await res.json(); const p = d.parsed[0].price;
    return { price: Number(p.price) * 10 ** Number(p.expo), source: "pyth-hermes" };
  } catch (e) {
    console.log(`pyth hermes failed (${e.message}) — falling back to coingecko`);
    const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd");
    const d = await res.json();
    return { price: d.solana.usd, source: "coingecko-fallback" };
  }
}
async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try { return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount); } catch { return 0; }
}
(async () => {
  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync("./devnet-wallet.json", "utf8"))));
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  provider.sendAndConfirm = async (tx, signers = []) => {
    tx.feePayer = kp.publicKey;
    const { blockhash } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.sign(kp, ...signers);
    const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
    for (let i = 0; i < 40; i++) {
      const st = (await conn.getSignatureStatuses([sig])).value[0];
      if (st) {
        if (st.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(st.err)}`);
        if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return sig;
      }
      await sleep(3000);
    }
    throw new Error(`tx ${sig} not confirmed in time (HTTP polling)`);
  };
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const close = await solPrice();
  const outcome = close.price > STRIKE ? "yes" : "no";
  console.log(`close   SOL $${close.price} (${close.source}) vs strike $${STRIKE} → resolving "${outcome}"`);
  await client.send.resolveMarket(MARKET, outcome);
  const m = await client.fetchMarket(MARKET);
  console.log(`resolved winningSide=${m.winningSide.toNumber()} (1=YES, 2=NO)`);
  await client.send.claimWinnings(MARKET);
  console.log(`claimed — final mUSDC balance: ${await usdcBalance(conn, kp.publicKey)}`);
})().catch((e) => { console.error(e); process.exit(1); });
