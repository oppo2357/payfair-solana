import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPaymentQuote,
  buildSolanaPayUri,
  estimateConstantProductImpactPct,
} from "../src/engine/checkout.js";
import { evaluateTokenSafety } from "../src/engine/safetyCheck.js";
import { isSpoofedReservePool } from "../src/clients/coingecko.js";
import { isValidSolanaAddress } from "../src/clients/solana.js";
import {
  FxRatesSnapshot,
  RecipientVerification,
  SOL_MINT,
  SolanaMintAudit,
  TokenMarketSnapshot,
  USDC_MINT,
} from "../src/types.js";

const SAMPLE_FX: FxRatesSnapshot = {
  fetchedAt: "2026-12-02T00:00:00.000Z",
  source: "CoinGecko API (Public)",
  solPriceUsd: 185,
  usdcPerFiat: {
    USD: 1.0,
    EUR: 0.92,
    GBP: 0.79,
    JPY: 150,
    CAD: 1.38,
    AUD: 1.52,
    MYR: 4.45,
    NGN: 1600,
    PHP: 58.5,
    SGD: 1.34,
  },
};

const VALID_RECIPIENT: RecipientVerification = {
  address: "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
  validBase58: true,
  activeOnMainnet: true,
  solBalance: 1.25,
  note: "Verified active wallet",
};

describe("PayFair Multi-Currency Solana Pay Checkout", () => {
  it("builds a spec-compliant Solana Pay URI and SVG QR for EUR paid in SOL", async () => {
    const market: TokenMarketSnapshot = {
      mint: SOL_MINT,
      symbol: "SOL",
      name: "Solana",
      priceUsd: 185,
      fdvUsd: 100_000_000_000,
      marketCapUsd: 90_000_000_000,
      volume24hUsd: 800_000_000,
      totalCleanLiquidityUsd: 250_000_000,
      topPool: {
        poolAddress: "pool_sol_usdc",
        name: "SOL / USDC",
        dex: "raydium clmm",
        reserveUsd: 80_000_000,
        volume24hUsd: 200_000_000,
        priceUsd: 185,
        priceChange24hPct: 2.1,
        buys24h: 45_000,
        sells4h: 0,
        sells24h: 41_000,
        createdAt: "2023-01-01T00:00:00.000Z",
        ageDays: 1400,
        spoofedReserve: false,
      } as TokenMarketSnapshot["topPool"],
      pools: [],
      fetchedAt: "2026-12-02T00:00:00.000Z",
      source: "CoinGecko Onchain API (Public)",
    };

    const quote = await buildPaymentQuote({
      merchantLabel: "Café Sol Berlin",
      memo: "Flat White & Croissant",
      recipient: VALID_RECIPIENT,
      fiatCurrency: "EUR",
      fiatAmount: 18.4,
      fx: SAMPLE_FX,
      tokenMarket: market,
      tokenDecimals: 9,
      baseUrl: "https://payfair.example",
    });

    // 18.4 EUR / 0.92 = $20.00 USDC
    assert.equal(quote.settlementUsdc, 20);
    assert.equal(quote.readiness, "READY");
    // Native SOL URI MUST NOT include spl-token parameter per Solana Pay spec
    assert.ok(quote.solanaPayUri.startsWith(`solana:${VALID_RECIPIENT.address}?`));
    assert.ok(!quote.solanaPayUri.includes("spl-token="));
    assert.ok(quote.qrSvg.includes("<svg"));
    assert.equal(quote.attribution, "Data by CoinGecko API");
  });

  it("includes spl-token parameter for SPL tokens and blocks overly thin liquidity pools", async () => {
    const thinMarket: TokenMarketSnapshot = {
      mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      symbol: "THIN",
      name: "Thin Token",
      priceUsd: 0.05,
      fdvUsd: 500_000,
      marketCapUsd: null,
      volume24hUsd: 3_000,
      totalCleanLiquidityUsd: 4_000,
      topPool: {
        poolAddress: "thin_pool",
        name: "THIN / SOL",
        dex: "pumpswap",
        reserveUsd: 4_000,
        volume24hUsd: 3_000,
        priceUsd: 0.05,
        priceChange24hPct: -18,
        buys24h: 40,
        sells24h: 120,
        createdAt: "2026-12-01T20:00:00.000Z",
        ageDays: 0.2,
        spoofedReserve: false,
      },
      pools: [],
      fetchedAt: "2026-12-02T00:00:00.000Z",
      source: "CoinGecko Onchain API (Public)",
    };

    const quote = await buildPaymentQuote({
      merchantLabel: "Tokyo Ramen",
      memo: "Bowl #7",
      recipient: VALID_RECIPIENT,
      fiatCurrency: "JPY",
      fiatAmount: 15_000, // $100
      fx: SAMPLE_FX,
      tokenMarket: thinMarket,
      tokenDecimals: 6,
    });

    assert.equal(quote.readiness, "TOO_THIN");
    assert.ok(quote.solanaPayUri.includes(`spl-token=${thinMarket.mint}`));
    assert.ok(quote.estimatedSwapImpactPct > 1.5);
  });

  it("sets zero swap impact and zero buffer for direct USDC payments", async () => {
    const usdcMarket: TokenMarketSnapshot = {
      mint: USDC_MINT,
      symbol: "USDC",
      name: "USD Coin",
      priceUsd: 1,
      fdvUsd: null,
      marketCapUsd: null,
      volume24hUsd: 500_000_000,
      totalCleanLiquidityUsd: 150_000_000,
      topPool: null,
      pools: [],
      fetchedAt: "2026-12-02T00:00:00.000Z",
      source: "CoinGecko API",
    };

    const quote = await buildPaymentQuote({
      merchantLabel: "Manila Studio",
      memo: "Design Deposit",
      recipient: VALID_RECIPIENT,
      fiatCurrency: "PHP",
      fiatAmount: 5850,
      fx: SAMPLE_FX,
      tokenMarket: usdcMarket,
      tokenDecimals: 6,
    });

    assert.equal(quote.settlementUsdc, 100);
    assert.equal(quote.estimatedSwapImpactPct, 0);
    assert.equal(quote.slippageBufferPct, 0);
    assert.equal(quote.tokenAmountDisplay, "100");
  });
});

describe("PayFair Plain-English Token Safety Evaluator", () => {
  it("grades an established, revoked-authority, deep-liquidity token as SAFE", () => {
    const market: TokenMarketSnapshot = {
      mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      symbol: "JUP",
      name: "Jupiter",
      priceUsd: 0.92,
      fdvUsd: 9_200_000_000,
      marketCapUsd: 1_400_000_000,
      volume24hUsd: 42_000_000,
      totalCleanLiquidityUsd: 18_500_000,
      topPool: {
        poolAddress: "jup_usdc_pool",
        name: "JUP / USDC",
        dex: "orca",
        reserveUsd: 8_200_000,
        volume24hUsd: 18_000_000,
        priceUsd: 0.92,
        priceChange24hPct: 3.4,
        buys24h: 5_100,
        sells24h: 4_700,
        createdAt: "2024-01-31T00:00:00.000Z",
        ageDays: 670,
        spoofedReserve: false,
      },
      pools: [],
      fetchedAt: "2026-12-02T00:00:00.000Z",
      source: "CoinGecko Onchain API (Public)",
    };

    const audit: SolanaMintAudit = {
      mint: market.mint,
      exists: true,
      isNativeSol: false,
      decimals: 6,
      supplyUi: 10_000_000_000,
      mintAuthorityRevoked: true,
      freezeAuthorityRevoked: true,
      top5HolderSharePct: 24.5,
      largestHolderSharePct: 8.1,
      holderCountSampled: 20,
      rpcSlot: 476_444_000,
    };

    const report = evaluateTokenSafety("JUP", market, audit);
    assert.equal(report.verdict, "SAFE");
    assert.ok(report.safetyScore >= 90);
    assert.equal(report.buyCosts.length, 3);
    assert.equal(report.attribution, "Data by CoinGecko API");
  });

  it("flags an active freezeAuthority + thin liquidity rug trap as AVOID", () => {
    const rugMarket: TokenMarketSnapshot = {
      mint: "Rug1111111111111111111111111111111111111111",
      symbol: "RUGME",
      name: "Rug Token",
      priceUsd: 0.0004,
      fdvUsd: 400_000,
      marketCapUsd: null,
      volume24hUsd: 900,
      totalCleanLiquidityUsd: 2_200,
      topPool: {
        poolAddress: "rug_pool",
        name: "RUGME / SOL",
        dex: "pumpswap",
        reserveUsd: 2_200,
        volume24hUsd: 900,
        priceUsd: 0.0004,
        priceChange24hPct: -62,
        buys24h: 12,
        sells24h: 98,
        createdAt: "2026-12-02T01:00:00.000Z",
        ageDays: 0.1,
        spoofedReserve: false,
      },
      pools: [],
      fetchedAt: "2026-12-02T00:00:00.000Z",
      source: "CoinGecko Onchain API (Public)",
    };

    const audit: SolanaMintAudit = {
      mint: rugMarket.mint,
      exists: true,
      isNativeSol: false,
      decimals: 6,
      supplyUi: 1_000_000_000,
      mintAuthorityRevoked: false,
      freezeAuthorityRevoked: false,
      top5HolderSharePct: 78.4,
      largestHolderSharePct: 45.2,
      holderCountSampled: 20,
      rpcSlot: 476_444_000,
    };

    const report = evaluateTokenSafety("RUGME", rugMarket, audit);
    assert.equal(report.verdict, "AVOID");
    assert.ok(report.safetyScore < 30);
    assert.ok(report.checks.some((c) => c.id === "freeze-authority" && c.status === "FAIL"));
    assert.ok(report.checks.some((c) => c.id === "mint-authority" && c.status === "FAIL"));
  });

  it("detects spoofed-reserve pools and validates base58 addresses", () => {
    assert.equal(isSpoofedReservePool(2_300_000_000, 1_700_000), true);
    assert.equal(isSpoofedReservePool(80_000_000, 140_000_000), false);
    assert.equal(isValidSolanaAddress("vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg"), true);
    assert.equal(isValidSolanaAddress("not-a-solana-wallet"), false);
    assert.ok(estimateConstantProductImpactPct(100, 100_000) < 0.2);
    assert.ok(
      buildSolanaPayUri({
        recipient: VALID_RECIPIENT.address,
        amount: "1.5",
        mint: SOL_MINT,
        isNativeSol: true,
        label: "Shop",
        message: "Coffee",
      }).startsWith("solana:")
    );
  });
});
