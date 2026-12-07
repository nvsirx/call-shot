const fs = require("fs");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync("./devnet-wallet.json", "utf8"))));
const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
const client = PmAmmClient.fromProvider(provider, new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
(async () => {
  const m = await client.fetchMarket(new PublicKey("6c46cMCdatgauxaeMQNCBk6PJHfd4QTJw2u4hg8XkbFV"));
  console.log("endTs", m.endTs.toNumber(), new Date(m.endTs.toNumber()*1000).toISOString());
  console.log("winningSide", m.winningSide && m.winningSide.toNumber ? m.winningSide.toNumber() : m.winningSide);
  console.log("resolved-ish fields:", Object.keys(m).filter(k => /resol|win|claim/i.test(k)).map(k => k + "=" + (m[k] && m[k].toNumber ? m[k].toNumber() : m[k])).join(", "));
})();
