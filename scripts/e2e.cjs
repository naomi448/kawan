// Kawan end-to-end proof on devnet: a fresh "user" wallet runs the full cycle
// the app offers — faucet funds -> buy YES -> sell part -> create own market ->
// trade it -> wait for expiry -> resolve -> claim winnings.
// Devnet only, play money. Run: node e2e.cjs
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram, Transaction } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { estimateSwapOutput, i80f48ToNumber } = require("@pm-amm/sdk/math");

const RPC = "https://api.devnet.solana.com";
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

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
    throw new Error(`confirm timeout ${sig}`);
  };
  return conn;
}
async function tokBal(conn, mint, owner) {
  try { return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value.uiAmount); } catch { return 0; }
}
function state(m) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  return { x: i80f48ToNumber(m.reserveYes) * (lEff / lLast), y: i80f48ToNumber(m.reserveNo) * (lEff / lLast), lEff };
}

async function main() {
  const conn = patchConfirm(new Connection(RPC, "confirmed"));
  const builder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "seed", "devnet-wallet.json"), "utf8"))));
  const user = Keypair.generate();
  log("user wallet", user.publicKey.toBase58());

  // 1. faucet mUSDC (role player, exactly like the app's burner kit)
  const res = await fetch(FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: user.publicKey.toBase58(), role: "player" }) });
  const body = await res.json();
  if (!res.ok) throw new Error(`faucet ${res.status}: ${body.error}`);
  log(`faucet: ${body.amount} mUSDC (sol drip: ${body.sol}, skipped: ${body.solSkipped ?? "-"})`);

  // 2. top up SOL from the builder wallet (stand-in for the faucet's SOL drip,
  //    whose reserve is currently empty — see README "Honest limitations")
  const topup = new Transaction().add(SystemProgram.transfer({ fromPubkey: builder.publicKey, toPubkey: user.publicKey, lamports: 0.15 * LAMPORTS_PER_SOL }));
  const sig = await conn.sendTransaction(topup, [builder]);
  await conn.confirmTransaction(sig);
  log("SOL top-up 0.15 from builder, user SOL =", (await conn.getBalance(user.publicKey)) / LAMPORTS_PER_SOL, "· mUSDC =", await tokBal(conn, USDC_MINT, user.publicKey));

  const provider = new AnchorProvider(conn, new Wallet(user), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const featured = new PublicKey(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "app", "src", "lib", "curated.json"), "utf8"))[0].marketPda);

  // 3. buy YES 10 mUSDC on a featured market
  let m = await client.fetchMarket(featured);
  let st = state(m);
  let { output } = estimateSwapOutput(st.x, st.y, st.lEff, 10_000_000 * 0.98, "yes");
  await client.send.swap(featured, "usdcToYes", 10_000_000, Math.floor(output * 0.99));
  const yesBal = await tokBal(conn, client.yesMint(featured), user.publicKey);
  log(`bought YES on featured market -> holds ${yesBal.toFixed(4)} YES`);

  // 4. sell half the YES back
  const sellRaw = Math.floor((yesBal / 2) * 1_000_000);
  m = await client.fetchMarket(featured); st = state(m);
  ({ output } = estimateSwapOutput(st.x, st.y, st.lEff, sellRaw, "no")); // placeholder, real min-out below uses curve sell estimate via sdk math on yes->usdc is not in estimateSwapOutput; use 50% floor
  await client.send.swap(featured, "yesToUsdc", sellRaw, Math.floor(sellRaw * 0.3));
  log(`sold half YES -> mUSDC now ${await tokBal(conn, USDC_MINT, user.publicKey)}, YES left ${(await tokBal(conn, client.yesMint(featured), user.publicKey)).toFixed(4)}`);

  // 5. create own 10-minute market, buy YES, wait, resolve YES, claim
  const { marketPda } = await client.send.createMarket({ name: "E2E: Will this demo cycle complete?", durationSecs: 600, initialPriceBps: 5000, depositUsdc: 20 });
  const mine = new PublicKey(marketPda);
  log("created own market", marketPda);
  m = await client.fetchMarket(mine); st = state(m);
  ({ output } = estimateSwapOutput(st.x, st.y, st.lEff, 5_000_000 * 0.98, "yes"));
  await client.send.swap(mine, "usdcToYes", 5_000_000, Math.floor(output * 0.99));
  const myYes = await tokBal(conn, client.yesMint(mine), user.publicKey);
  log(`bought ${myYes.toFixed(4)} YES on own market; waiting for expiry…`);
  const endTs = m.endTs.toNumber();
  while (Math.floor(Date.now() / 1000) <= endTs + 2) await sleep(5000);
  await client.send.resolveMarket(mine, "yes");
  log("resolved YES");
  const before = await tokBal(conn, USDC_MINT, user.publicKey);
  await client.send.claimWinnings(mine);
  const after = await tokBal(conn, USDC_MINT, user.publicKey);
  log(`claimed winnings: mUSDC ${before} -> ${after} (expect +${myYes.toFixed(2)})`);
  if (after - before < myYes - 0.01) throw new Error("claim amount mismatch");
  log("E2E PASS — full cycle: faucet → buy → sell → create → trade → resolve → claim");
}
main().catch((e) => { console.error("E2E FAIL", e); process.exit(1); });
