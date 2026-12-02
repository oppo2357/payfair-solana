# PayFair — Everyday Solana Payments & Plain-English Token Safety

> **Live Demo**: https://payfair-solana-262249810904.us-central1.run.app  
> **Superteam × CoinGecko "Long Tail" Hackathon — Consumer Apps Track**  
> Market prices, multi-currency FX rates, and Solana DEX pool liquidity: **Data by CoinGecko API**

PayFair is a consumer-simple Solana web app, Solana Pay QR generator, Solana Actions (Blink) endpoint, and headless CLI built for everyday people — zero jargon, zero ten-tab trading terminals.

It solves two daily consumer problems in one clean daylight interface:
1. **Pay Any Token (Multi-Currency Solana Pay Checkout)**: A merchant prices a bill in their local currency (**EUR, USD, GBP, JPY, CAD, AUD, MYR, NGN, PHP, or SGD**). The customer pays with **any liquid Solana token** they hold (`SOL`, `USDC`, `JUP`, `BONK`, `WIF`, `PYTH`, `JitoSOL`, or any pasted SPL mint). PayFair quotes the live CoinGecko FX + token rate, verifies that Solana DEX liquidity is deep enough to settle without painful slippage, verifies the merchant wallet on Solana Mainnet, and generates both a **scannable Solana Pay QR code** and a **Solana Actions (Blink) URL**.
2. **Before You Buy (Plain-English Token Safety Check)**: Paste any token name or Solana mint address (or tap a live freshly launched Solana pool) and get an immediate traffic-light verdict (**Safe to Use**, **Check Carefully**, or **High Risk — Be Very Careful**) backed by 5 plain-English Q&As and an everyday **$50 / $250 / $1,000 Cost-to-Buy** spread estimate.

---

## Screenshots

### 1. Pay Any Token — Local Currency to Live Solana Pay QR & Liquidity Check
![PayFair Multi-Currency Solana Pay Checkout](docs/screenshots/01-pay-any-token-eur-sol.png)

### 2. Before You Buy — Plain-English Safety Check on an Established Solana Token (`JUP`)
![PayFair Plain-English Safety Check Safe](docs/screenshots/02-before-you-buy-jup-safe.png)

### 3. Before You Buy — Live Warning on a Freshly Launched Solana Pool
![PayFair Plain-English Safety Check Fresh Launch](docs/screenshots/03-before-you-buy-new-launch.png)

---

## How CoinGecko API is Used

PayFair uses CoinGecko data directly across both user flows (and works out of the box on CoinGecko's public endpoints, seamlessly upgrading to CoinGecko Analyst/Pro when `COINGECKO_API_KEY` is provided via `.env` or the session-only **API Key** modal):

- **Multi-Fiat FX & Spot Rates (`/api/v3/simple/price`)**: Queries live `usd-coin` and `solana` exchange rates across 10 everyday fiat currencies (`USD`, `EUR`, `GBP`, `JPY`, `CAD`, `AUD`, `MYR`, `NGN`, `PHP`, `SGD`) so local merchants price in their own currency while settling in USDC value.
- **Solana Token Prices & Pool Depth (`/networks/solana/tokens/{mint}` and `/networks/solana/tokens/{mint}/pools`)**: Computes exact customer token amounts, checks real pool depth to estimate constant-product swap slippage (`$50 / $250 / $1,000` clips and merchant checkout size), filters out spoofed-reserve pools (`reserve >= $50M` with `<2%` daily volume turnover), and surfaces 24h buy/sell order balance and pool age.
- **Instant Symbol Search & Live Launch Feed (`/search/pools?network=solana`, `/networks/solana/new_pools`)**: Lets newcomers type `"JUP"` or `"BONK"` instead of memorizing 44-character mint addresses, and lets users test live freshly launched Solana tokens in one click.
- **Attribution**: Every checkout card, safety report, Blink metadata payload, CLI printout, and footer displays **Data by CoinGecko API**.

## How Solana is Used

- **Solana Mainnet JSON-RPC (`getAccountInfo` `jsonParsed`)**: Directly inspects SPL token mint accounts on Solana Mainnet to verify `mintAuthority === null` (*"Can the creator print unlimited new tokens?"*) and `freezeAuthority === null` (*"Can the creator freeze your wallet?"*), plus decimals and live supply.
- **Solana Holder Concentration (`getTokenLargestAccounts`)**: Computes top-5 and top-1 holder share directly from Solana Mainnet to flag insider-concentrated tokens.
- **Solana Merchant & Receipt Verification (`getBalance` & `getTransaction` `jsonParsed`)**: Validates merchant wallet addresses on Mainnet before generating a QR code and lets merchants/customers paste any Solana transaction signature to verify live confirmation and network fee.
- **Solana Pay & Solana Actions (Blinks)**: Generates spec-compliant `solana:<recipient>?amount=...&spl-token=...&label=...&message=...&memo=...` URIs + ISO/IEC 18004 SVG QR codes scannable by Phantom, Solflare, and Backpack, and serves `/actions.json` + `/api/actions/pay` with official Solana Actions v2.1.3 CORS headers.

---

## Quick Start

### Prerequisites
- Node.js 22+ (`node -v`)

### Local Setup
```bash
git clone https://github.com/oppo2357/payfair-solana.git
cd payfair-solana
cp .env.example .env   # Optional: works without any API key
npm install
npm run build
npm start
```
Open `http://localhost:3110` in your browser.

### Headless CLI
```bash
# Check any Solana token in plain English
npm run cli -- check JUP

# Quote a multi-currency Solana Pay checkout from the terminal
npm run cli -- quote --amount 18.50 --currency EUR --token SOL --to vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg --label "Café Sol" --memo "Flat white"
```

### Tests & Typecheck
```bash
npm run typecheck
npm test
```

### Deploy to Google Cloud Run (1 Command)
```bash
gcloud run deploy payfair-solana \
  --source . \
  --region us-central1 \
  --allow-unauthenticated
```

---

## Security & Privacy
- **Zero committed secrets**: `.env` is gitignored; `.env.example` contains only empty placeholders.
- **Session-only API key option**: Any optional CoinGecko Analyst/Pro key entered in the UI modal lives strictly in browser memory for the current session.

## License
MIT
