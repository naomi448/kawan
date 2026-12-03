// Kawan — seed script: creates the starter markets for the devnet demo.
// Devnet ONLY. Wallet lives in ./devnet-wallet.json (gitignored, play money).
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = path.join(__dirname, "devnet-wallet.json");
const OUT_FILE = path.join(__dirname, "markets.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DAY = 86400;
const MARKETS = [
  { name: "Will SOL close 2026 above $200?", durationSecs: 6 * DAY, initialPriceBps: 3400, depositUsdc: 60 },
  { name: "Will BTC close 2026 above $100k?", durationSecs: 6 * DAY, initialPriceBps: 6100, depositUsdc: 60 },
  { name: "Will Starship fly again before Christmas?", durationSecs: 3 * DAY, initialPriceBps: 6800, depositUsdc: 50 },
  { name: "Will it rain in Jakarta tomorrow?", durationSecs: 1 * DAY, initialPriceBps: 4500, depositUsdc: 40 },
  { name: "Will ETH outperform SOL this week?", durationSecs: 4 * DAY, initialPriceBps: 4800, depositUsdc: 50 },
];

const LONG_MARKETS = [
  { name: "Will SOL end 2026 above $200?", durationSecs: 30 * DAY, initialPriceBps: 3400, depositUsdc: 60 },
  { name: "Will BTC end 2026 above $100k?", durationSecs: 30 * DAY, initialPriceBps: 6100, depositUsdc: 60 },
  { name: "Will Starship fly again before New Year?", durationSecs: 27 * DAY, initialPriceBps: 7200, depositUsdc: 50 },
  { name: "Will ETH outperform SOL in December?", durationSecs: 27 * DAY, initialPriceBps: 4600, depositUsdc: 50 },
  { name: "Will Jakarta see rain on New Year's Eve?", durationSecs: 28 * DAY, initialPriceBps: 5500, depositUsdc: 40 },
];

function loadWallet() {
  if (fs.existsSync(WALLET_FILE)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  return kp;
}
async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try { return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount); } catch { return 0; }
}
async function ensureFunds(conn, owner) {
  if ((await usdcBalance(conn, owner)) < 300) {
    console.log("claiming faucet…");
    const res = await fetch(`${APP}/api/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: owner.toBase58() }) });
    const body = await res.json();
    if (!res.ok) { console.error(`faucet ${res.status}: ${body.error}`); process.exit(1); }
    await conn.confirmTransaction(body.signature, "confirmed");
    console.log(`faucet ok: ${body.amount} mUSDC, sol drip ${body.sol}`);
  }
  let bal = await conn.getBalance(owner);
  if (bal < 0.3 * LAMPORTS_PER_SOL) {
    try {
      const sig = await conn.requestAirdrop(owner, 1 * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
    } catch (e) { console.log("airdrop failed:", e.message.split("\n")[0]); }
    bal = await conn.getBalance(owner);
  }
  console.log(`balance ${(bal / LAMPORTS_PER_SOL).toFixed(3)} SOL · ${await usdcBalance(conn, owner)} mUSDC`);
  if (bal < 0.25 * LAMPORTS_PER_SOL) { console.error("not enough devnet SOL to seed 5 markets (~0.05 each)"); process.exit(1); }
}

// The sandbox egress proxy breaks websocket subscriptions, which web3.js
// confirmTransaction relies on. Replace it with HTTP polling of signature
// statuses — same semantics, no ws.
function patchConfirm(conn) {
  conn.confirmTransaction = async (strategy) => {
    const sig = typeof strategy === "string" ? strategy : strategy.signature;
    for (let i = 0; i < 45; i++) {
      const { value } = await conn.getSignatureStatuses([sig]);
      const v = value[0];
      if (v) {
        if (v.err) throw new Error(`tx failed: ${JSON.stringify(v.err)}`);
        if (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized") return { context: { slot: v.slot }, value: { err: null } };
      }
      await sleep(2000);
    }
    throw new Error(`confirm timeout for ${sig}`);
  };
  return conn;
}

async function main() {
  const conn = patchConfirm(new Connection(RPC, "confirmed"));
  const kp = loadWallet();
  console.log(`builder wallet ${kp.publicKey.toBase58()}`);
  await ensureFunds(conn, kp.publicKey);
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const existing = fs.existsSync(OUT_FILE) ? JSON.parse(fs.readFileSync(OUT_FILE, "utf8")) : [];
  const done = new Set(existing.map((m) => m.name));
  const out = [...existing];
  for (const spec of [...MARKETS, ...LONG_MARKETS]) {
    if (done.has(spec.name)) { console.log(`skip (already): ${spec.name}`); continue; }
    const { marketId, marketPda, signature } = await client.send.createMarket(spec);
    const rec = { ...spec, marketId, marketPda, signature, authority: kp.publicKey.toBase58() };
    out.push(rec);
    fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
    console.log(`created #${marketId} ${marketPda} — ${spec.name}`);
    await sleep(800);
  }
  // demo trades so prices move a little and the board looks alive
  for (const rec of out) {
    if (rec.demoTrade) continue;
    try {
      const m = await client.fetchMarket(new PublicKey(rec.marketPda));
      const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");
      const now = Math.floor(Date.now() / 1000);
      const endTs = m.endTs.toNumber();
      const lZero = i80f48ToNumber(m.lZero);
      const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
      const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
      const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
      const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
      const dir = rec.marketId % 2 === 0 ? "usdcToYes" : "usdcToNo";
      const { output } = estimateSwapOutput(x, y, lEff, 5_000_000 * 0.98, dir === "usdcToYes" ? "yes" : "no");
      await client.send.swap(new PublicKey(rec.marketPda), dir, 5_000_000, Math.floor(output * 0.99));
      rec.demoTrade = dir;
      fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
      console.log(`demo trade on #${rec.marketId}: ${dir} 5 mUSDC`);
    } catch (e) { console.log(`demo trade skipped for #${rec.marketId}:`, e.message?.slice(0, 160)); }
    await sleep(600);
  }
  console.log("DONE", OUT_FILE);
}
main().catch((e) => { console.error(e); process.exit(1); });
