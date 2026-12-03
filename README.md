# 🔮 Kawan — Friendly Prediction Markets on Solana

**Kawan** (Indonesian for *friend / buddy*) is a consumer front-end for prediction
markets that anyone can use in one tap — no wallet install, no sign-up, no real
money. Pick a question, buy YES or NO with play money, and claim your winnings
when the market resolves. Creating your own market for your friends takes under
a minute.

Built for the Solana Foundation **“Perps and Prediction Markets”** hackathon
(Dec 1–8, 2026) on top of the open-source **[pm-AMM](https://predict-pm-amm.dev)**
engine — Paradigm's prediction-market AMM — running on Solana **devnet**.

## Live demo

- App: *(Vercel URL — see submission)*
- Network: Solana devnet · Collateral: mock USDC (mUSDC, play money)
- Every visitor automatically gets a funded in-browser burner wallet
  (1,000 mUSDC from the pm-AMM faucet). Keys live in `localStorage` — devnet only,
  never use this pattern with real funds.

## What it does

- **Market board** — featured markets plus *every* live market on the pm-AMM
  devnet program, read straight from the chain (featured first, then fresh
  community markets), with live YES/NO prices from the pm-AMM curve.
- **One-tap trading** — buy YES/NO, sell your position, with exact quotes
  (the sponsor's `pm-amm-helpers` quoting, fee- and accrual-aware, 1% slippage
  bound). No wallet popups: the burner wallet signs in-page.
- **Positions & claiming** — your YES/NO holdings across all markets, and
  one-click `claimWinnings` (1 mUSDC per winning token) on resolved markets.
- **Create a market in < 1 minute** — templates for friends & office, crypto,
  sports & weather; custom question, starting price, duration (10 minutes to
  7 days) and starting liquidity. Creators resolve their own markets after they
  end, so a full create → trade → resolve → claim cycle works end-to-end.
- **Liquidity providing** — add liquidity to any market from its card.
- **Share links** — every market card copies a `?m=<address>` link that
  highlights the market for friends.

## Why Solana / why pm-AMM

Prediction markets need cheap, fast, always-on trading: Solana gives
sub-second finality and sub-cent fees, and pm-AMM's liquidity concentrates
around the current price and decays toward expiry — the right shape for
event markets. Kawan is the friendly face on that engine: the part a
non-crypto friend can actually use.

## Tech

- TypeScript + React + Vite (zero Rust/Anchor — everything goes through the
  official `@pm-amm/sdk`, which wraps all 34 pm-AMM instructions)
- `@solana/web3.js`, `@anchor-lang/core`, `@solana/spl-token`
- Burner-wallet kit and exact-quote helpers from the pm-AMM hackathon kit
  (copied into `src/lib/`, credited there)
- Deployed on Vercel (free tier); public devnet RPC

## Run it locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build into dist/
```

## Seed the featured markets (optional)

```bash
# creates scripts/devnet-wallet.json (devnet-only keypair), claims faucet
# mUSDC and creates the featured markets + a small demo trade on each.
# Needs a little devnet SOL for account rent (~0.05 SOL per market) —
# get it from https://faucet.solana.com
node scripts/seed.cjs
# then copy scripts/markets.json over src/lib/curated.json
```

## Honest limitations

- **Devnet only.** Resolution is manual (the market creator resolves), because
  pm-AMM has no oracle yet — Kawan surfaces that honestly in the UI.
- The shared pm-AMM faucet drips a little devnet SOL to new wallets; when its
  SOL reserve runs dry, new wallets can hold mUSDC but cannot pay fees until it
  refills. The app detects this and explains it instead of failing silently.
- The pm-AMM program is unaudited; another reason this product demo stays on
  devnet with play money.

## Credits

- pm-AMM program, SDK, burner kit & helpers: PREDICT Spark / sparkfun-labs
  (`@pm-amm/sdk`, https://github.com/sparkfun-labs/pm-amm) — open-source
  components declared per the hackathon rules.
- Everything else (this app, concept, copy, seed markets) was built during the
  hackathon window, Dec 3–8, 2026.
