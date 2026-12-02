export type FiatCurrency =
  | "USD"
  | "EUR"
  | "GBP"
  | "JPY"
  | "CAD"
  | "AUD"
  | "MYR"
  | "NGN"
  | "PHP"
  | "SGD";

export interface FiatMeta {
  code: FiatCurrency;
  symbol: string;
  name: string;
  decimals: number;
}

export const SUPPORTED_FIATS: Record<FiatCurrency, FiatMeta> = {
  USD: { code: "USD", symbol: "$", name: "US Dollar", decimals: 2 },
  EUR: { code: "EUR", symbol: "€", name: "Euro", decimals: 2 },
  GBP: { code: "GBP", symbol: "£", name: "British Pound", decimals: 2 },
  JPY: { code: "JPY", symbol: "¥", name: "Japanese Yen", decimals: 0 },
  CAD: { code: "CAD", symbol: "CA$", name: "Canadian Dollar", decimals: 2 },
  AUD: { code: "AUD", symbol: "A$", name: "Australian Dollar", decimals: 2 },
  MYR: { code: "MYR", symbol: "RM", name: "Malaysian Ringgit", decimals: 2 },
  NGN: { code: "NGN", symbol: "₦", name: "Nigerian Naira", decimals: 0 },
  PHP: { code: "PHP", symbol: "₱", name: "Philippine Peso", decimals: 2 },
  SGD: { code: "SGD", symbol: "S$", name: "Singapore Dollar", decimals: 2 },
};

export interface PresetToken {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  isNativeSol?: boolean;
}

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const POPULAR_SOLANA_TOKENS: PresetToken[] = [
  { symbol: "SOL", name: "Solana", mint: SOL_MINT, decimals: 9, isNativeSol: true },
  { symbol: "USDC", name: "USD Coin", mint: USDC_MINT, decimals: 6 },
  { symbol: "JUP", name: "Jupiter", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6 },
  { symbol: "BONK", name: "Bonk", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", decimals: 5 },
  { symbol: "WIF", name: "dogwifhat", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", decimals: 6 },
  { symbol: "PYTH", name: "Pyth Network", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", decimals: 6 },
  { symbol: "JitoSOL", name: "Jito Staked SOL", mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", decimals: 9 },
];

export interface FxRatesSnapshot {
  fetchedAt: string;
  source: string;
  usdcPerFiat: Record<FiatCurrency, number>; // How many fiat units equal 1 USDC (~1 USD)
  solPriceUsd: number;
}

export interface TokenPoolSummary {
  poolAddress: string;
  name: string;
  dex: string;
  reserveUsd: number;
  volume24hUsd: number;
  priceUsd: number;
  priceChange24hPct: number;
  buys24h: number;
  sells24h: number;
  createdAt: string | null;
  ageDays: number | null;
  spoofedReserve: boolean;
}

export interface TokenMarketSnapshot {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number;
  totalCleanLiquidityUsd: number;
  topPool: TokenPoolSummary | null;
  pools: TokenPoolSummary[];
  fetchedAt: string;
  source: string;
}

export interface SolanaMintAudit {
  mint: string;
  exists: boolean;
  isNativeSol: boolean;
  decimals: number | null;
  supplyUi: number | null;
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
  top5HolderSharePct: number | null;
  largestHolderSharePct: number | null;
  holderCountSampled: number;
  rpcSlot: number | null;
  note?: string;
}

export interface RecipientVerification {
  address: string;
  validBase58: boolean;
  activeOnMainnet: boolean;
  solBalance: number | null;
  note: string;
}

export type CheckoutReadiness = "READY" | "CAUTION" | "TOO_THIN";

export interface PaymentQuoteResult {
  merchantLabel: string;
  memo: string;
  recipient: RecipientVerification;
  fiatCurrency: FiatCurrency;
  fiatSymbol: string;
  fiatAmount: number;
  settlementUsdc: number;
  fxRateFiatPerUsd: number;
  payToken: {
    symbol: string;
    name: string;
    mint: string;
    decimals: number;
    isNativeSol: boolean;
    priceUsd: number;
  };
  estimatedSwapImpactPct: number;
  slippageBufferPct: number;
  tokenAmountExact: number;
  tokenAmountDisplay: string;
  effectiveLiquidityUsd: number;
  readiness: CheckoutReadiness;
  readinessHeadline: string;
  readinessDetail: string;
  solanaPayUri: string;
  blinkActionUrl: string;
  qrSvg: string;
  quoteExpiresAt: string;
  attribution: string;
  dataSource: string;
}

export type SafetyVerdict = "SAFE" | "CAUTION" | "AVOID";

export interface PlainCheckItem {
  id: string;
  question: string;
  status: "PASS" | "WARN" | "FAIL" | "INFO";
  answer: string;
  detail: string;
}

export interface BuyCostEstimate {
  clipUsd: number;
  estimatedSlippagePct: number;
  estimatedLossUsd: number;
  verdict: string;
}

export interface TokenSafetyReport {
  query: string;
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number;
  priceChange24hPct: number;
  verdict: SafetyVerdict;
  verdictHeadline: string;
  verdictSummary: string;
  safetyScore: number;
  checks: PlainCheckItem[];
  buyCosts: BuyCostEstimate[];
  marketStats: {
    cleanLiquidityUsd: number;
    volume24hUsd: number;
    buys24h: number;
    sells24h: number;
    poolAgeDays: number | null;
    topDex: string | null;
    topPoolAddress: string | null;
    fdvUsd: number | null;
  };
  onchainAudit: SolanaMintAudit;
  links: {
    solscan: string;
    geckoTerminal: string;
  };
  fetchedAt: string;
  attribution: string;
  dataSource: string;
}

export interface ReceiptVerificationResult {
  signature: string;
  confirmed: boolean;
  slot: number | null;
  blockTimeIso: string | null;
  status: "CONFIRMED" | "FAILED" | "NOT_FOUND";
  feeSol: number | null;
  summary: string;
  solscanUrl: string;
}
