import QRCode from "qrcode";
import {
  CheckoutReadiness,
  FiatCurrency,
  FxRatesSnapshot,
  PaymentQuoteResult,
  RecipientVerification,
  SOL_MINT,
  SUPPORTED_FIATS,
  TokenMarketSnapshot,
  USDC_MINT,
} from "../types.js";

export interface BuildCheckoutInput {
  merchantLabel: string;
  memo: string;
  recipient: RecipientVerification;
  fiatCurrency: FiatCurrency;
  fiatAmount: number;
  fx: FxRatesSnapshot;
  tokenMarket: TokenMarketSnapshot;
  tokenDecimals: number;
  baseUrl?: string;
}

export function estimateConstantProductImpactPct(tradeUsd: number, liquidityUsd: number): number {
  if (!Number.isFinite(tradeUsd) || tradeUsd <= 0) return 0;
  if (!Number.isFinite(liquidityUsd) || liquidityUsd <= 0) return 100;
  // Constant-product two-sided pool: one side holds ~50% of TVL -> price impact ≈ trade / (2 * side) = trade / TVL,
  // slightly better with concentrated liquidity; we use conservative trade / (0.85 * liquidityUsd) * 100
  return Number(Math.min(99.9, (tradeUsd / (0.85 * liquidityUsd)) * 100).toFixed(3));
}

export function formatTokenAmount(amount: number, priceUsd: number, maxDecimals: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "0";
  let precision = 4;
  if (priceUsd >= 50) precision = 5;
  else if (priceUsd >= 1) precision = 4;
  else if (priceUsd >= 0.01) precision = 2;
  else precision = 0;
  precision = Math.min(precision, Math.max(0, maxDecimals));
  const fixed = amount.toFixed(precision);
  return precision > 0 ? fixed.replace(/\.?0+$/, "") : fixed;
}

export function buildSolanaPayUri(params: {
  recipient: string;
  amount: string;
  mint: string;
  isNativeSol: boolean;
  label: string;
  message: string;
  memo?: string;
}): string {
  const qs = new URLSearchParams();
  qs.set("amount", params.amount);
  if (!params.isNativeSol) {
    qs.set("spl-token", params.mint);
  }
  if (params.label.trim()) qs.set("label", params.label.trim());
  if (params.message.trim()) qs.set("message", params.message.trim());
  if (params.memo && params.memo.trim()) qs.set("memo", params.memo.trim());
  return `solana:${params.recipient.trim()}?${qs.toString()}`;
}

export async function buildPaymentQuote(input: BuildCheckoutInput): Promise<PaymentQuoteResult> {
  const fiatMeta = SUPPORTED_FIATS[input.fiatCurrency];
  if (!fiatMeta) {
    throw new Error(`Unsupported currency: ${input.fiatCurrency}`);
  }
  if (!Number.isFinite(input.fiatAmount) || input.fiatAmount <= 0) {
    throw new Error("Invoice amount must be greater than zero.");
  }

  const fxRateFiatPerUsd = input.fx.usdcPerFiat[input.fiatCurrency];
  if (!Number.isFinite(fxRateFiatPerUsd) || fxRateFiatPerUsd <= 0) {
    throw new Error(`Missing live FX rate for ${input.fiatCurrency}`);
  }

  const settlementUsdc = Number((input.fiatAmount / fxRateFiatPerUsd).toFixed(2));
  const isUsdc = input.tokenMarket.mint === USDC_MINT;
  const isNativeSol = input.tokenMarket.mint === SOL_MINT;
  const tokenPriceUsd = isUsdc ? 1 : input.tokenMarket.priceUsd;

  if (!Number.isFinite(tokenPriceUsd) || tokenPriceUsd <= 0) {
    throw new Error(`Could not determine live USD price for ${input.tokenMarket.symbol}.`);
  }

  // Use clean top-pool + multi-pool depth (capped to realistic single-route depth)
  const effectiveLiquidityUsd = isUsdc
    ? Math.max(100_000_000, input.tokenMarket.totalCleanLiquidityUsd)
    : Math.max(input.tokenMarket.topPool?.reserveUsd ?? 0, input.tokenMarket.totalCleanLiquidityUsd * 0.6);

  const estimatedSwapImpactPct = isUsdc
    ? 0
    : estimateConstantProductImpactPct(settlementUsdc, effectiveLiquidityUsd);

  let readiness: CheckoutReadiness = "READY";
  let slippageBufferPct = isUsdc ? 0 : 0.15;
  let readinessHeadline = "Ready to pay — deep market liquidity";
  let readinessDetail = isUsdc
    ? `Paying directly in USDC settles 1:1 with zero swap slippage to the merchant.`
    : `${input.tokenMarket.symbol} has $${Math.round(effectiveLiquidityUsd).toLocaleString("en-US")} in clean Solana pool liquidity. Estimated swap impact for $${settlementUsdc.toFixed(2)} is ${estimatedSwapImpactPct.toFixed(2)}%.`;

  if (!isUsdc && (effectiveLiquidityUsd < 25_000 || estimatedSwapImpactPct >= 1.5)) {
    readiness = "TOO_THIN";
    slippageBufferPct = Math.min(5, Number((estimatedSwapImpactPct * 1.4).toFixed(2)));
    readinessHeadline = "Liquidity too thin for this payment size";
    readinessDetail = `${input.tokenMarket.symbol} only has $${Math.round(effectiveLiquidityUsd).toLocaleString("en-US")} in verified liquidity. Paying $${settlementUsdc.toFixed(2)} could lose ~${estimatedSwapImpactPct.toFixed(2)}% in swap slippage. Recommend switching to SOL or USDC.`;
  } else if (!isUsdc && (effectiveLiquidityUsd < 150_000 || estimatedSwapImpactPct >= 0.25)) {
    readiness = "CAUTION";
    slippageBufferPct = Number(Math.max(0.4, estimatedSwapImpactPct * 1.25).toFixed(2));
    readinessHeadline = "Payable with small price buffer";
    readinessDetail = `Moderate liquidity ($${Math.round(effectiveLiquidityUsd).toLocaleString("en-US")}). We added a ${slippageBufferPct.toFixed(2)}% safety buffer so the merchant still receives the full ${fiatMeta.symbol}${input.fiatAmount.toFixed(fiatMeta.decimals)}.`;
  }

  const usdNeededWithBuffer = settlementUsdc * (1 + slippageBufferPct / 100);
  const tokenAmountExact = usdNeededWithBuffer / tokenPriceUsd;
  const tokenAmountDisplay = formatTokenAmount(tokenAmountExact, tokenPriceUsd, input.tokenDecimals);

  const label = input.merchantLabel.trim() || "PayFair Merchant";
  const memo = input.memo.trim() || `Invoice ${fiatMeta.symbol}${input.fiatAmount.toFixed(fiatMeta.decimals)} ${fiatMeta.code}`;
  const message = `${fiatMeta.symbol}${input.fiatAmount.toFixed(fiatMeta.decimals)} ${fiatMeta.code} (${tokenAmountDisplay} ${input.tokenMarket.symbol}) — ${memo}`;

  const solanaPayUri = buildSolanaPayUri({
    recipient: input.recipient.address,
    amount: tokenAmountDisplay,
    mint: input.tokenMarket.mint,
    isNativeSol,
    label,
    message,
    memo,
  });

  const qrSvg = await QRCode.toString(solanaPayUri, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 240,
    color: {
      dark: "#12211B",
      light: "#FFFFFF",
    },
  });

  const base = (input.baseUrl || "").replace(/\/$/, "");
  const blinkQs = new URLSearchParams({
    to: input.recipient.address,
    amount: String(input.fiatAmount),
    currency: input.fiatCurrency,
    token: input.tokenMarket.mint,
    label,
    memo,
  });
  const blinkActionUrl = `${base}/api/actions/pay?${blinkQs.toString()}`;

  return {
    merchantLabel: label,
    memo,
    recipient: input.recipient,
    fiatCurrency: input.fiatCurrency,
    fiatSymbol: fiatMeta.symbol,
    fiatAmount: input.fiatAmount,
    settlementUsdc,
    fxRateFiatPerUsd,
    payToken: {
      symbol: input.tokenMarket.symbol,
      name: input.tokenMarket.name,
      mint: input.tokenMarket.mint,
      decimals: input.tokenDecimals,
      isNativeSol,
      priceUsd: tokenPriceUsd,
    },
    estimatedSwapImpactPct,
    slippageBufferPct,
    tokenAmountExact,
    tokenAmountDisplay,
    effectiveLiquidityUsd,
    readiness,
    readinessHeadline,
    readinessDetail,
    solanaPayUri,
    blinkActionUrl,
    qrSvg,
    quoteExpiresAt: new Date(Date.now() + 180_000).toISOString(),
    attribution: "Data by CoinGecko API",
    dataSource: `${input.fx.source} + ${input.tokenMarket.source}`,
  };
}
