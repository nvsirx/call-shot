const fs = require("fs");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync("./devnet-wallet.json", "utf8"))));
const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  throw new Error(`tx ${sig} not confirmed in time`);
};
const client = PmAmmClient.fromProvider(provider, new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
const MARKET = new PublicKey("6c46cMCdatgauxaeMQNCBk6PJHfd4QTJw2u4hg8XkbFV");
async function bal() {
  const ata = getAssociatedTokenAddressSync(new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"), kp.publicKey);
  try { return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount); } catch { return 0; }
}
(async () => {
  console.log("mUSDC before claim:", await bal());
  try {
    const sig = await client.send.claimWinnings(MARKET);
    console.log("claimWinnings tx:", sig);
  } catch (e) {
    console.log("claimWinnings error:", e.message ? e.message.slice(0, 400) : e);
  }
  console.log("mUSDC after claim:", await bal());
})().catch((e) => { console.error(e); process.exit(1); });
