import {
  FiatCurrency,
  FxRatesSnapshot,
  POPULAR_SOLANA_TOKENS,
  SOL_MINT,
  SUPPORTED_FIATS,
  TokenMarketSnapshot,
  TokenPoolSummary,
  USDC_MINT,
} from "../types.js";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 180_000;
const cache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): T {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry<T>(
  url: string,
  headers: Record<string, string> = {},
  attempts = 3
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": "PayFair-Solana/1.0",
          ...headers,
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 429 && i < attempts - 1) {
        await sleep(1200 * (i + 1));
        continue;
      }
      if (!res.ok) {
        throw new Error(`CoinGecko HTTP ${res.status} for ${url}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        await sleep(700 * (i + 1));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function resolveApiKey(overrideKey?: string): string {
  return (overrideKey ?? process.env.COINGECKO_API_KEY ?? "").trim();
}

function spotBaseUrl(apiKey: string): { base: string; headers: Record<string, string>; label: string } {
  if (apiKey) {
    return {
      base: "https://pro-api.coingecko.com/api/v3",
      headers: { "x-cg-pro-api-key": apiKey },
      label: "CoinGecko Pro API",
    };
  }
  return {
    base: "https://api.coingecko.com/api/v3",
    headers: {},
    label: "CoinGecko API (Public)",
  };
}

function onchainBaseUrl(apiKey: string): { base: string; headers: Record<string, string>; label: string } {
  if (apiKey) {
    return {
      base: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: { "x-cg-pro-api-key": apiKey },
      label: "CoinGecko Onchain Pro API",
    };
  }
  return {
    base: "https://api.geckoterminal.com/api/v2",
    headers: {},
    label: "CoinGecko Onchain API (Public)",
  };
}

export function isSpoofedReservePool(reserveUsd: number, volume24hUsd: number): boolean {
  if (!Number.isFinite(reserveUsd) || reserveUsd <= 0) return false;
  const turnover = volume24hUsd / reserveUsd;
  return reserveUsd >= 50_000_000 && turnover < 0.02;
}

export async function fetchFxRates(apiKeyOverride?: string): Promise<FxRatesSnapshot> {
  const apiKey = resolveApiKey(apiKeyOverride);
  const cacheKey = `fx:${apiKey ? "pro" : "pub"}`;
  const cached = getCached<FxRatesSnapshot>(cacheKey);
  if (cached) return cached;

  const { base, headers, label } = spotBaseUrl(apiKey);
  const fiats = (Object.keys(SUPPORTED_FIATS) as FiatCurrency[]).map((c) => c.toLowerCase()).join(",");
  const url = `${base}/simple/price?ids=usd-coin,solana&vs_currencies=${fiats}`;

  const data = await fetchJsonWithRetry<Record<string, Record<string, number>>>(url, headers);
  const usdc = data["usd-coin"] ?? {};
  const sol = data["solana"] ?? {};

  const usdcPerFiat = {} as Record<FiatCurrency, number>;
  for (const code of Object.keys(SUPPORTED_FIATS) as FiatCurrency[]) {
    const val = Number(usdc[code.toLowerCase()]);
    if (!Number.isFinite(val) || val <= 0) {
      throw new Error(`Missing CoinGecko FX rate for ${code}`);
    }
    usdcPerFiat[code] = val;
  }

  const solPriceUsd = Number(sol.usd);
  if (!Number.isFinite(solPriceUsd) || solPriceUsd <= 0) {
    throw new Error("Missing CoinGecko SOL/USD spot price");
  }

  return setCached(cacheKey, {
    fetchedAt: new Date().toISOString(),
    source: label,
    usdcPerFiat,
    solPriceUsd,
  });
}

interface RawPoolItem {
  id: string;
  attributes?: {
    address?: string;
    name?: string;
    reserve_in_usd?: string | number;
    base_token_price_usd?: string | number;
    quote_token_price_usd?: string | number;
    pool_created_at?: string;
    price_change_percentage?: { h24?: string | number };
    volume_usd?: { h24?: string | number };
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: {
    dex?: { data?: { id?: string } };
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
  };
}

function parsePoolItem(item: RawPoolItem, targetMint?: string): TokenPoolSummary {
  const attr = item.attributes ?? {};
  const reserveUsd = Number(attr.reserve_in_usd ?? 0) || 0;
  const volume24hUsd = Number(attr.volume_usd?.h24 ?? 0) || 0;
  const baseId = item.relationships?.base_token?.data?.id ?? "";
  const quoteId = item.relationships?.quote_token?.data?.id ?? "";
  const isTargetQuote = Boolean(targetMint && quoteId.endsWith(`_${targetMint}`) && !baseId.endsWith(`_${targetMint}`));
  const priceUsd = Number(isTargetQuote ? attr.quote_token_price_usd : attr.base_token_price_usd) || 0;
  const priceChange24hPct = Number(attr.price_change_percentage?.h24 ?? 0) || 0;
  const buys24h = Number(attr.transactions?.h24?.buys ?? 0) || 0;
  const sells24h = Number(attr.transactions?.h24?.sells ?? 0) || 0;
  const createdAt = attr.pool_created_at ?? null;
  let ageDays: number | null = null;
  if (createdAt) {
    const ms = Date.now() - Date.parse(createdAt);
    if (Number.isFinite(ms) && ms >= 0) {
      ageDays = Number((ms / 86_400_000).toFixed(1));
    }
  }
  const dexRaw = item.relationships?.dex?.data?.id ?? "solana-dex";
  return {
    poolAddress: attr.address ?? item.id.replace(/^solana_/, ""),
    name: attr.name ?? "Solana Pool",
    dex: dexRaw.replace(/-/g, " "),
    reserveUsd,
    volume24hUsd,
    priceUsd,
    priceChange24hPct,
    buys24h,
    sells24h,
    createdAt,
    ageDays,
    spoofedReserve: isSpoofedReservePool(reserveUsd, volume24hUsd),
  };
}

export async function resolveQueryToMint(
  query: string,
  apiKeyOverride?: string
): Promise<{ mint: string; symbolHint?: string; nameHint?: string }> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("Please enter a Solana token name, symbol, or mint address.");
  }

  // Exact match against popular presets first (symbol or mint)
  const preset = POPULAR_SOLANA_TOKENS.find(
    (t) => t.symbol.toLowerCase() === trimmed.toLowerCase() || t.mint === trimmed
  );
  if (preset) {
    return { mint: preset.mint, symbolHint: preset.symbol, nameHint: preset.name };
  }

  // Base58 Solana mint address (32-44 chars)
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) {
    return { mint: trimmed };
  }

  // Otherwise search CoinGecko onchain Solana pools by keyword
  const apiKey = resolveApiKey(apiKeyOverride);
  const { base, headers } = onchainBaseUrl(apiKey);
  const cacheKey = `search:${apiKey ? "pro" : "pub"}:${trimmed.toLowerCase()}`;
  const cached = getCached<{ mint: string; symbolHint?: string; nameHint?: string }>(cacheKey);
  if (cached) return cached;

  const url = `${base}/search/pools?query=${encodeURIComponent(trimmed)}&network=solana`;
  const resp = await fetchJsonWithRetry<{ data?: RawPoolItem[] }>(url, headers);
  const pools = (resp.data ?? []).filter((p) => {
    const r = Number(p.attributes?.reserve_in_usd ?? 0);
    const v = Number(p.attributes?.volume_usd?.h24 ?? 0);
    return !isSpoofedReservePool(r, v);
  });

  if (pools.length === 0) {
    throw new Error(`No active Solana pools found matching "${trimmed}". Try pasting the token's Solana mint address.`);
  }

  // Pick highest-volume legitimate pool matching the query
  pools.sort((a, b) => Number(b.attributes?.volume_usd?.h24 ?? 0) - Number(a.attributes?.volume_usd?.h24 ?? 0));
  const best = pools[0];
  const baseId = best.relationships?.base_token?.data?.id ?? "";
  const mint = baseId.replace(/^solana_/, "");
  if (!mint) {
    throw new Error(`Could not resolve Solana mint address for "${trimmed}".`);
  }
  const symbolHint = (best.attributes?.name ?? "").split("/")[0]?.trim();
  return setCached(cacheKey, { mint, symbolHint }, 300_000);
}

export async function fetchTokenMarketSnapshot(
  mint: string,
  apiKeyOverride?: string
): Promise<TokenMarketSnapshot> {
  const apiKey = resolveApiKey(apiKeyOverride);
  const cacheKey = `token:${apiKey ? "pro" : "pub"}:${mint}`;
  const cached = getCached<TokenMarketSnapshot>(cacheKey);
  if (cached) return cached;

  const { base, headers, label } = onchainBaseUrl(apiKey);

  // Fetch token info & top pools
  const tokenUrl = `${base}/networks/solana/tokens/${encodeURIComponent(mint)}`;
  const poolsUrl = `${base}/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`;

  const [tokenResp, poolsResp] = await Promise.all([
    fetchJsonWithRetry<{
      data?: {
        attributes?: {
          symbol?: string;
          name?: string;
          price_usd?: string | number;
          fdv_usd?: string | number;
          market_cap_usd?: string | number;
          volume_usd?: { h24?: string | number };
        };
      };
    }>(tokenUrl, headers).catch(() => ({ data: undefined })),
    fetchJsonWithRetry<{ data?: RawPoolItem[] }>(poolsUrl, headers),
  ]);

  const attr = tokenResp.data?.attributes ?? {};
  const parsedPools = (poolsResp.data ?? []).map((item) => parsePoolItem(item, mint));
  const cleanPools = parsedPools
    .filter((p) => !p.spoofedReserve)
    .sort((a, b) => b.reserveUsd - a.reserveUsd);

  const preset = POPULAR_SOLANA_TOKENS.find((t) => t.mint === mint);
  const topPool = cleanPools[0] ?? parsedPools[0] ?? null;
  const poolBaseSymbol = topPool?.name ? topPool.name.split("/")[0]?.trim() : undefined;

  let priceUsd = Number(attr.price_usd ?? 0) || topPool?.priceUsd || 0;
  if (mint === USDC_MINT && (!Number.isFinite(priceUsd) || priceUsd <= 0)) {
    priceUsd = 1;
  }
  if (mint === SOL_MINT && (!Number.isFinite(priceUsd) || priceUsd <= 0)) {
    const fx = await fetchFxRates(apiKeyOverride);
    priceUsd = fx.solPriceUsd;
  }

  const totalCleanLiquidityUsd = cleanPools.reduce((sum, p) => sum + p.reserveUsd, 0);
  const volume24hUsd =
    Number(attr.volume_usd?.h24 ?? 0) ||
    cleanPools.reduce((sum, p) => sum + p.volume24hUsd, 0);

  return setCached(cacheKey, {
    mint,
    symbol: preset?.symbol ?? attr.symbol ?? poolBaseSymbol ?? "UNKNOWN",
    name: preset?.name ?? attr.name ?? attr.symbol ?? poolBaseSymbol ?? "Unknown Solana Token",
    priceUsd,
    fdvUsd: attr.fdv_usd ? Number(attr.fdv_usd) || null : null,
    marketCapUsd: attr.market_cap_usd ? Number(attr.market_cap_usd) || null : null,
    volume24hUsd,
    totalCleanLiquidityUsd,
    topPool,
    pools: cleanPools.slice(0, 5),
    fetchedAt: new Date().toISOString(),
    source: label,
  });
}

export interface NewLaunchSample {
  mint: string;
  symbol: string;
  poolName: string;
  reserveUsd: number;
  volume24hUsd: number;
  ageMinutes: number | null;
}

export async function fetchFreshLaunchSamples(apiKeyOverride?: string): Promise<NewLaunchSample[]> {
  const apiKey = resolveApiKey(apiKeyOverride);
  const cacheKey = `new_samples:${apiKey ? "pro" : "pub"}`;
  const cached = getCached<NewLaunchSample[]>(cacheKey);
  if (cached) return cached;

  const { base, headers } = onchainBaseUrl(apiKey);
  const url = `${base}/networks/solana/new_pools?page=1`;
  const resp = await fetchJsonWithRetry<{ data?: RawPoolItem[] }>(url, headers);
  const out: NewLaunchSample[] = [];
  const seen = new Set<string>();

  for (const item of resp.data ?? []) {
    const baseId = item.relationships?.base_token?.data?.id ?? "";
    const mint = baseId.replace(/^solana_/, "");
    if (!mint || seen.has(mint) || mint === SOL_MINT || mint === USDC_MINT) continue;
    seen.add(mint);
    const attr = item.attributes ?? {};
    const reserveUsd = Number(attr.reserve_in_usd ?? 0) || 0;
    const volume24hUsd = Number(attr.volume_usd?.h24 ?? 0) || 0;
    const createdAt = attr.pool_created_at;
    let ageMinutes: number | null = null;
    if (createdAt) {
      const diff = (Date.now() - Date.parse(createdAt)) / 60_000;
      if (Number.isFinite(diff) && diff >= 0) ageMinutes = Math.round(diff);
    }
    const poolName = attr.name ?? "New Pool";
    const symbol = poolName.split("/")[0]?.trim() || "NEW";
    out.push({ mint, symbol, poolName, reserveUsd, volume24hUsd, ageMinutes });
    if (out.length >= 4) break;
  }

  return setCached(cacheKey, out, 120_000);
}
