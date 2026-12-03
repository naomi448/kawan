import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { decodeName, type MarketAccount } from "@pm-amm/sdk";
import { useBurnerWallet } from "./lib/useBurnerWallet";
import { marketState, quoteSwap, minOutput } from "./lib/pm-amm-helpers";
import curatedRaw from "./lib/curated.json";
import "./styles.css";

const MUSDC = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const curated = curatedRaw as { name: string; marketPda: string; marketId: number }[];
const curatedSet = new Set(curated.map((c) => c.marketPda));

interface Row {
  pda: PublicKey;
  account: MarketAccount;
  name: string;
}

const fmtUsd = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
function timeLeft(endTs: number) {
  const s = Math.max(0, endTs - Math.floor(Date.now() / 1000));
  if (s === 0) return "ended";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
}
const solscan = (addr: string) => `https://solscan.io/account/${addr}?cluster=devnet`;
const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;

const TEMPLATES: { group: string; items: { label: string; name: string; price: number }[] }[] = [
  { group: "Friends & office", items: [
    { label: "🎂 Birthday surprise", name: "Will the birthday surprise stay secret until the party?", price: 50 },
    { label: "🏃 Race day", name: "Will I finish the 10K run under 55 minutes?", price: 45 },
    { label: "🍜 Food bet", name: "Will our team lunch be noodles this Friday?", price: 55 },
  ]},
  { group: "Crypto", items: [
    { label: "◎ SOL price", name: "Will SOL close the week above $200?", price: 40 },
    { label: "₿ BTC price", name: "Will BTC close the month above $100k?", price: 60 },
  ]},
  { group: "Sports & world", items: [
    { label: "⚽ Match day", name: "Will the home team win this weekend?", price: 50 },
    { label: "🌧 Weather", name: "Will it rain in our city tomorrow?", price: 50 },
  ]},
];
const DURATIONS = [
  { label: "10 minutes (quick demo)", secs: 600 },
  { label: "1 hour", secs: 3600 },
  { label: "1 day", secs: 86400 },
  { label: "3 days", secs: 259200 },
  { label: "7 days", secs: 604800 },
];

export function App() {
  const { client, connection, publicKey, balances, status, error, refresh, exportKey, reset } = useBurnerWallet({ storageKey: "kawan-burner" });
  const [rows, setRows] = useState<Row[]>([]);
  const [positions, setPositions] = useState<Map<string, number>>(new Map());
  const [loadingMarkets, setLoadingMarkets] = useState(true);
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const [copied, setCopied] = useState(false);
  const focusPda = useMemo(() => new URLSearchParams(window.location.search).get("m"), []);
  const focusRef = useRef<HTMLDivElement | null>(null);

  // create form state
  const [cName, setCName] = useState("");
  const [cPrice, setCPrice] = useState(50);
  const [cDuration, setCDuration] = useState(86400);
  const [cDeposit, setCDeposit] = useState(25);

  const myKey = publicKey?.toBase58() ?? "";

  const loadMarkets = useCallback(async () => {
    if (!client) return;
    try {
      const all = await client.fetchAllMarkets(443);
      const list: Row[] = all
        .filter((r) => r.account.collateralMint.toBase58() === MUSDC)
        .map((r) => ({ pda: r.publicKey, account: r.account, name: decodeName(r.account.name) || `Market #${r.account.marketId.toString()}` }));
      list.sort((a, b) => {
        const ca = curatedSet.has(a.pda.toBase58()) ? 0 : 1;
        const cb = curatedSet.has(b.pda.toBase58()) ? 0 : 1;
        if (ca !== cb) return ca - cb;
        if (ca === 0) return curated.findIndex((c) => c.marketPda === a.pda.toBase58()) - curated.findIndex((c) => c.marketPda === b.pda.toBase58());
        return b.account.startTs.toNumber() - a.account.startTs.toNumber();
      });
      setRows(list);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingMarkets(false);
    }
  }, [client]);

  const loadPositions = useCallback(async () => {
    if (!publicKey) return;
    try {
      const res = await connection.getParsedTokenAccountsByOwner(publicKey, { programId: TOKEN_PROGRAM_ID });
      const map = new Map<string, number>();
      for (const { account } of res.value) {
        const info = account.data.parsed.info;
        const amt = Number(info.tokenAmount.uiAmount ?? 0);
        if (amt > 0) map.set(info.mint, amt);
      }
      setPositions(map);
    } catch { /* rate-limited: keep last known */ }
  }, [connection, publicKey]);

  useEffect(() => { if (status === "ready") { loadMarkets(); loadPositions(); } }, [status, loadMarkets, loadPositions]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible" && status === "ready") { loadMarkets(); loadPositions(); } }, 30000);
    return () => clearInterval(t);
  }, [status, loadMarkets, loadPositions]);
  useEffect(() => { if (focusPda && focusRef.current) focusRef.current.scrollIntoView({ behavior: "smooth", block: "center" }); }, [focusPda, rows]);

  const act = async (key: string, fn: () => Promise<string>, okMsg: string) => {
    setBusy(key); setNotice(null); setLastTx(null);
    try {
      const sig = await fn();
      setLastTx(sig); setNotice(okMsg);
      await Promise.all([loadMarkets(), loadPositions(), refresh()]);
    } catch (e) {
      setNotice(`⚠️ ${e instanceof Error ? e.message.slice(0, 220) : String(e)}`);
    } finally { setBusy(null); }
  };

  const buy = (row: Row, side: "yes" | "no") => {
    const amt = amounts[row.pda.toBase58()] ?? 10;
    const raw = Math.round(amt * 1_000_000);
    return act(`buy-${row.pda.toBase58()}`, async () => {
      const q = quoteSwap(row.account, side === "yes" ? "usdcToYes" : "usdcToNo", raw);
      return client!.send.swap(row.pda, side === "yes" ? "usdcToYes" : "usdcToNo", raw, minOutput(q));
    }, `Bought ${side.toUpperCase()} in “${row.name}” for ${amt} mUSDC.`);
  };
  const sell = (row: Row, side: "yes" | "no") => {
    const mint = side === "yes" ? row.account.yesMint.toBase58() : row.account.noMint.toBase58();
    const held = positions.get(mint) ?? 0;
    const raw = Math.floor(held * 1_000_000);
    return act(`sell-${row.pda.toBase58()}`, async () => {
      const q = quoteSwap(row.account, side === "yes" ? "yesToUsdc" : "noToUsdc", raw);
      return client!.send.swap(row.pda, side === "yes" ? "yesToUsdc" : "noToUsdc", raw, minOutput(q));
    }, `Sold all ${held.toFixed(2)} ${side.toUpperCase()} from “${row.name}”.`);
  };
  const addLiquidity = (row: Row) => {
    const amt = amounts[row.pda.toBase58()] ?? 10;
    return act(`lp-${row.pda.toBase58()}`, () => client!.send.depositLiquidity(row.pda, amt), `Added ${amt} mUSDC of liquidity to “${row.name}”. You are now one of its market makers.`);
  };
  const resolve = (row: Row, side: "yes" | "no") =>
    act(`resolve-${row.pda.toBase58()}`, () => client!.send.resolveMarket(row.pda, side), `Resolved “${row.name}” as ${side.toUpperCase()}. Winners can now claim 1 mUSDC per winning token.`);
  const claim = (row: Row) =>
    act(`claim-${row.pda.toBase58()}`, () => client!.send.claimWinnings(row.pda), `Winnings claimed from “${row.name}”. 🏆`);
  const create = () => {
    if (!cName.trim()) { setNotice("Give your market a question first."); return; }
    return act("create", async () => {
      const r = await client!.send.createMarket({ name: cName.trim(), durationSecs: cDuration, initialPriceBps: Math.round(cPrice * 100), depositUsdc: cDeposit });
      setCName("");
      return r.signature;
    }, "Your market is live! Share its link from the card below so friends can trade it.");
  };

  const visible = rows.filter((r) => {
    const st = marketState(r.account);
    return showEnded || (!st.resolved && !st.expired);
  });
  const featured = visible.filter((r) => curatedSet.has(r.pda.toBase58()));
  const community = visible.filter((r) => !curatedSet.has(r.pda.toBase58())).slice(0, 12);
  const myPositions = rows.filter((r) => (positions.get(r.account.yesMint.toBase58()) ?? 0) > 0 || (positions.get(r.account.noMint.toBase58()) ?? 0) > 0);
  const lowSol = balances !== null && balances.sol < 0.002;

  const card = (row: Row) => {
    const st = marketState(row.account);
    const pda = row.pda.toBase58();
    const yesHeld = positions.get(row.account.yesMint.toBase58()) ?? 0;
    const noHeld = positions.get(row.account.noMint.toBase58()) ?? 0;
    const amt = amounts[pda] ?? 10;
    const mine = row.account.authority.toBase58() === myKey;
    const winnerHeld = st.winner === "yes" ? yesHeld : st.winner === "no" ? noHeld : 0;
    let quoteText = "";
    if (!st.resolved && !st.expired && amt > 0) {
      try {
        const q = quoteSwap(row.account, "usdcToYes", Math.round(amt * 1_000_000));
        quoteText = `${amt} mUSDC ≈ ${(q.out / 1e6).toFixed(2)} YES`;
      } catch { /* ignore */ }
    }
    return (
      <div className={`card ${focusPda === pda ? "focus" : ""}`} key={pda} ref={focusPda === pda ? focusRef : undefined}>
        <div className="card-top">
          <span className="chip">{st.resolved ? `Resolved · ${st.winner?.toUpperCase()} won` : st.expired ? "Ended · awaiting resolution" : timeLeft(row.account.endTs.toNumber())}</span>
          {mine && <span className="chip mine">your market</span>}
          <a className="explorer" href={solscan(pda)} target="_blank" rel="noreferrer">Solscan ↗</a>
        </div>
        <h3>{row.name}</h3>
        <div className="bar"><div className="bar-yes" style={{ width: `${Math.round(st.price * 100)}%` }} /></div>
        <div className="bar-labels"><span>YES {Math.round(st.price * 100)}%</span><span>NO {Math.round((1 - st.price) * 100)}%</span></div>
        {(yesHeld > 0 || noHeld > 0) && <p className="holding">You hold {yesHeld > 0 && <b>{yesHeld.toFixed(2)} YES</b>}{yesHeld > 0 && noHeld > 0 && " · "}{noHeld > 0 && <b>{noHeld.toFixed(2)} NO</b>}</p>}
        {!st.resolved && !st.expired && (
          <>
            <div className="amounts">
              {[5, 10, 25, 50].map((v) => (
                <button key={v} className={amt === v ? "amt active" : "amt"} onClick={() => setAmounts({ ...amounts, [pda]: v })}>{v}</button>
              ))}
              <span className="quote">{quoteText}</span>
            </div>
            <div className="actions">
              <button className="buy yes" disabled={busy !== null || status !== "ready"} onClick={() => buy(row, "yes")}>Buy YES</button>
              <button className="buy no" disabled={busy !== null || status !== "ready"} onClick={() => buy(row, "no")}>Buy NO</button>
            </div>
            <div className="actions subtle">
              {yesHeld > 0 && <button disabled={busy !== null} onClick={() => sell(row, "yes")}>Sell YES</button>}
              {noHeld > 0 && <button disabled={busy !== null} onClick={() => sell(row, "no")}>Sell NO</button>}
              <button disabled={busy !== null} onClick={() => addLiquidity(row)}>Add liquidity</button>
              <button onClick={() => { const url = `${window.location.origin}${window.location.pathname}?m=${pda}`; navigator.clipboard?.writeText(url); setNotice("Market link copied — send it to your friends!"); }}>Share link</button>
            </div>
          </>
        )}
        {st.expired && !st.resolved && mine && (
          <div className="actions">
            <button className="buy yes" disabled={busy !== null} onClick={() => resolve(row, "yes")}>Resolve YES</button>
            <button className="buy no" disabled={busy !== null} onClick={() => resolve(row, "no")}>Resolve NO</button>
          </div>
        )}
        {st.expired && !st.resolved && !mine && <p className="muted">Only this market's creator can resolve it.</p>}
        {st.resolved && winnerHeld > 0 && <button className="buy yes" disabled={busy !== null} onClick={() => claim(row)}>🏆 Claim {winnerHeld.toFixed(2)} mUSDC winnings</button>}
        {busy && busy.endsWith(pda) && <p className="muted">Sending transaction…</p>}
      </div>
    );
  };

  return (
    <div className="page">
      <header>
        <div className="logo">🔮 Kawan</div>
        <div className="tag">friendly prediction markets</div>
        <div className="wallet">
          {status === "ready" && publicKey ? (
            <>
              <span title={myKey}>👛 {short(myKey)}</span>
              <span>{balances ? `${fmtUsd(balances.usdc)} mUSDC · ${balances.sol.toFixed(3)} SOL` : "…"}</span>
              <button className="mini" onClick={() => { const k = exportKey(); if (k) { navigator.clipboard?.writeText(k); setCopied(true); setTimeout(() => setCopied(false), 2000); } }}>{copied ? "copied!" : "copy key"}</button>
              <button className="mini" onClick={() => { if (window.confirm("Start over with a fresh wallet? Your current play-money wallet will be forgotten on this device.")) reset(); }}>new wallet</button>
            </>
          ) : status === "error" ? <span>⚠️ {error}</span> : <span>Setting up your play wallet…</span>}
        </div>
      </header>

      <section className="hero">
        <h1>Bet on anything.<br />With your <em>kawan</em> — your friends.</h1>
        <p>Kawan turns any question into a live prediction market in under a minute: “Will it rain tomorrow?”, “Will SOL close above $200?”, “Will the surprise stay secret?”. No sign-up, no wallet install — your browser gets a play-money wallet with <b>1,000 mUSDC</b>, and every trade settles on Solana devnet through the <b>pm-AMM</b> engine, the automated market maker designed for prediction markets by Paradigm.</p>
        <div className="steps">
          <div><b>1</b> Pick a market — or create your own below</div>
          <div><b>2</b> Buy YES or NO with play money, one tap</div>
          <div><b>3</b> When it resolves, winners claim 1 mUSDC per token</div>
        </div>
        {lowSol && <p className="warn">⛽ Heads-up: the shared devnet faucet's SOL reserve is running dry right now, so new wallets may hold 0 SOL for fees. Your mUSDC is safe — trading unlocks as soon as the faucet refills (it is run by the pm-AMM team). If you already have devnet SOL, use “copy key” to import this wallet into Phantom/Solflare and fund it there.</p>}
        {notice && <p className="notice">{notice} {lastTx && <a href={solscanTx(lastTx)} target="_blank" rel="noreferrer">view tx ↗</a>}</p>}
      </section>

      <section>
        <h2>Featured markets</h2>
        {loadingMarkets ? <p className="muted">Loading markets from devnet…</p> : featured.length === 0 ? <p className="muted">No featured markets are live right now — create the first one below.</p> : <div className="grid">{featured.map(card)}</div>}
      </section>

      {myPositions.length > 0 && (
        <section>
          <h2>Your positions</h2>
          <div className="grid">{myPositions.map(card)}</div>
        </section>
      )}

      <section className="create">
        <h2>Create a market in under a minute</h2>
        <p className="muted">Start from a template, or write your own question. Creating costs about 0.04 devnet SOL in account rent plus your starting liquidity — all play money.</p>
        {TEMPLATES.map((g) => (
          <div key={g.group} className="tpl-row">
            <span className="tpl-group">{g.group}:</span>
            {g.items.map((t) => <button key={t.label} className="tpl" onClick={() => { setCName(t.name); setCPrice(t.price); }}>{t.label}</button>)}
          </div>
        ))}
        <label>Question (max 64 characters on-chain)
          <input value={cName} maxLength={64} onChange={(e) => setCName(e.target.value)} placeholder="Will … ?" />
        </label>
        <div className="form-row">
          <label>Starting YES price: {cPrice}%
            <input type="range" min={5} max={95} value={cPrice} onChange={(e) => setCPrice(Number(e.target.value))} />
          </label>
          <label>Duration
            <select value={cDuration} onChange={(e) => setCDuration(Number(e.target.value))}>
              {DURATIONS.map((d) => <option key={d.secs} value={d.secs}>{d.label}</option>)}
            </select>
          </label>
          <label>Starting liquidity (mUSDC)
            <input type="number" min={5} max={500} value={cDeposit} onChange={(e) => setCDeposit(Number(e.target.value))} />
          </label>
        </div>
        <button className="buy yes big" disabled={busy !== null || status !== "ready"} onClick={create}>{busy === "create" ? "Creating…" : "Create market"}</button>
        <p className="muted">As the creator you are the market's resolver: after it ends, come back and settle it YES or NO from its card.</p>
      </section>

      {community.length > 0 && (
        <section>
          <h2>Fresh from the community</h2>
          <p className="muted">Every live market anyone created on the pm-AMM devnet program — Kawan reads them all straight from the chain.</p>
          <div className="grid">{community.map(card)}</div>
        </section>
      )}

      <section>
        <label className="toggle"><input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.target.checked)} /> Show ended & resolved markets</label>
      </section>

      <footer>
        <p>Kawan is built on the open-source <a href="https://predict-pm-amm.dev" target="_blank" rel="noreferrer">pm-AMM</a> engine (Paradigm's prediction-market AMM) on Solana <b>devnet</b> — every token here is play money with no real value. Built for the Solana Foundation “Perps and Prediction Markets” hackathon, Dec 2026. Why Solana? Sub-second trades, fees under a cent, and an AMM whose liquidity concentrates where the action is as the deadline nears.</p>
      </footer>
    </div>
  );
}

export function mount() {
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
