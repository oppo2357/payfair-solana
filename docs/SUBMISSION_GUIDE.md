# PayFair — Superteam × CoinGecko Long Tail Submission Guide

- **Track**: `Long Tail: Consumer Apps with CoinGecko Data`
- **Listing URL**: https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data/
- **Repository**: https://github.com/oppo2357/payfair-solana
- **Attribution**: Data by CoinGecko API

## 1-Line Pitch
PayFair lets everyday merchants price in 10 local currencies and accept any liquid Solana token via scannable Solana Pay QR & Blinks — paired with a 1-second plain-English "Before You Buy" token safety check.

## Suggested Submission Description (Copy-Paste)
PayFair is a consumer-first Solana web app, Solana Pay QR/Blink generator, and CLI built around one question: *could someone new to crypto use it without help?*

- **Pay Any Token (Multi-Currency Solana Pay Checkout)**: Merchants price in EUR, USD, GBP, JPY, CAD, AUD, MYR, NGN, PHP, or SGD. Customers pick any liquid Solana token (SOL, USDC, JUP, BONK, WIF, PYTH, JitoSOL, or any pasted SPL mint). PayFair pulls live CoinGecko `/simple/price` FX rates and CoinGecko Onchain Solana pool liquidity to compute exact token amounts, warn if pool liquidity is too thin for the payment size, verify the merchant wallet on Solana Mainnet RPC, and generate a scannable Solana Pay QR code + Solana Actions Blink (`/actions.json`, `/api/actions/pay`) + live Solana transaction receipt verifier.
- **Before You Buy (Plain-English Safety Check)**: Translates Solana Mainnet RPC (`mintAuthority`, `freezeAuthority`, `getTokenLargestAccounts`) and CoinGecko Onchain liquidity/volume/buy-sell/pool-age data into a single traffic-light verdict (`Safe to Use`, `Check Carefully`, `High Risk`) with 5 plain-English Q&As and exact `$50 / $250 / $1,000` buy-cost slippage estimates.

Works out of the box with zero API key setup and upgrades seamlessly to a CoinGecko Analyst/Pro key via `.env` or session-only UI modal.

## 3-Minute Demo Video Script
1. **0:00–0:25** — Problem: everyday merchants price in local currency (EUR/JPY/PHP/NGN) and newcomers fear getting rugged or overpaying slippage on Solana tokens.
2. **0:25–1:20** — Live **Pay Any Token**: show `€18.50 EUR` paid in `SOL` → switch to `¥2,800 JPY` paid in `BONK` with one click → point out live CoinGecko FX rate, clean pool liquidity check, slippage buffer, scannable Solana Pay QR, Blink URL, and Solana Mainnet wallet verification.
3. **1:20–2:25** — Live **Before You Buy**: run check on `JUP` (`Safe to Use`, 5 plain-English Q&As, `$50/$250/$1,000` cost table) → tap a **live freshly launched Solana pool** chip to show PayFair catching thin liquidity / brand-new pool risk in plain English.
4. **2:25–2:50** — Quick glance at `/actions.json`, `/api/actions/pay` Blink metadata, headless CLI, and `npm test` (6/6 passing) + `"Data by CoinGecko API"` attribution.
