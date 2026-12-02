import {
  BuyCostEstimate,
  PlainCheckItem,
  SafetyVerdict,
  SolanaMintAudit,
  TokenMarketSnapshot,
  TokenSafetyReport,
} from "../types.js";
import { estimateConstantProductImpactPct } from "./checkout.js";

function formatUsdCompact(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

export function evaluateTokenSafety(
  query: string,
  market: TokenMarketSnapshot,
  audit: SolanaMintAudit
): TokenSafetyReport {
  const checks: PlainCheckItem[] = [];
  let score = 100;
  let hardRedFlags = 0;

  // 1. Mint authority ("Can the creator print unlimited new tokens?")
  if (audit.isNativeSol || audit.mintAuthorityRevoked === true) {
    checks.push({
      id: "mint-authority",
      question: "Can the creator print unlimited new tokens?",
      status: "PASS",
      answer: "No — supply is permanently locked.",
      detail: audit.isNativeSol
        ? "Native SOL has no central mint key."
        : "Verified on Solana Mainnet: mintAuthority is revoked (null).",
    });
  } else if (audit.mintAuthorityRevoked === false) {
    // Stablecoins like USDC legitimately retain mint authority; distinguish clearly
    const isStable = market.symbol.toUpperCase() === "USDC" || market.symbol.toUpperCase() === "USDT";
    if (isStable) {
      checks.push({
        id: "mint-authority",
        question: "Can the creator print unlimited new tokens?",
        status: "INFO",
        answer: "Regulated stablecoin issuer controls minting.",
        detail: `${market.symbol} is a fiat-backed stablecoin; its issuer retains onchain mintAuthority to issue/redeem against reserves.`,
      });
    } else {
      score -= 32;
      hardRedFlags += 1;
      checks.push({
        id: "mint-authority",
        question: "Can the creator print unlimited new tokens?",
        status: "FAIL",
        answer: "Yes — mint key is still active!",
        detail: "The token creator still holds Solana mintAuthority and could mint more supply at any moment, diluting buyers.",
      });
    }
  } else {
    score -= 8;
    checks.push({
      id: "mint-authority",
      question: "Can the creator print unlimited new tokens?",
      status: "INFO",
      answer: "Could not verify on Solana RPC right now.",
      detail: audit.note ?? "Retry in a few seconds for live Solana RPC confirmation.",
    });
  }

  // 2. Freeze authority ("Can the creator lock your wallet from selling?")
  if (audit.isNativeSol || audit.freezeAuthorityRevoked === true) {
    checks.push({
      id: "freeze-authority",
      question: "Can the creator freeze your wallet from selling?",
      status: "PASS",
      answer: "No — nobody can lock your tokens.",
      detail: "Verified on Solana Mainnet: freezeAuthority is revoked (null).",
    });
  } else if (audit.freezeAuthorityRevoked === false) {
    const isStable = market.symbol.toUpperCase() === "USDC" || market.symbol.toUpperCase() === "USDT";
    if (isStable) {
      checks.push({
        id: "freeze-authority",
        question: "Can the creator freeze your wallet from selling?",
        status: "INFO",
        answer: "Issuer compliance freeze enabled (standard for USDC/USDT).",
        detail: "Regulated stablecoins include freezeAuthority for legal compliance.",
      });
    } else {
      score -= 35;
      hardRedFlags += 1;
      checks.push({
        id: "freeze-authority",
        question: "Can the creator freeze your wallet from selling?",
        status: "FAIL",
        answer: "Yes — creator can freeze buyer wallets!",
        detail: "Active freezeAuthority is a classic honeypot risk on non-stablecoin Solana tokens.",
      });
    }
  } else {
    checks.push({
      id: "freeze-authority",
      question: "Can the creator freeze your wallet from selling?",
      status: "INFO",
      answer: "Could not verify on Solana RPC right now.",
      detail: "Solana Mainnet RPC check was unavailable during this lookup.",
    });
  }

  // 3. Liquidity depth ("Can you easily cash back out?")
  const cleanLiq = market.totalCleanLiquidityUsd;
  const vol24h = market.volume24hUsd;
  if (cleanLiq >= 500_000) {
    checks.push({
      id: "liquidity",
      question: "Is there enough cash in the market to sell back easily?",
      status: "PASS",
      answer: `Yes — ${formatUsdCompact(cleanLiq)} in verified pool depth.`,
      detail: `24h trading volume is ${formatUsdCompact(vol24h)} across active Solana DEX pools (spoofed pools automatically excluded).`,
    });
  } else if (cleanLiq >= 50_000) {
    score -= 12;
    checks.push({
      id: "liquidity",
      question: "Is there enough cash in the market to sell back easily?",
      status: "WARN",
      answer: `Moderate — ${formatUsdCompact(cleanLiq)} available.`,
      detail: `Fine for small everyday amounts ($50–$500), but larger orders will move the price. 24h volume: ${formatUsdCompact(vol24h)}.`,
    });
  } else {
    score -= 35;
    hardRedFlags += 1;
    checks.push({
      id: "liquidity",
      question: "Is there enough cash in the market to sell back easily?",
      status: "FAIL",
      answer: `Very thin — only ${formatUsdCompact(cleanLiq)} in pool depth.`,
      detail: "With under $50K in real pool cash, even a small sale can crash the price or leave you stuck.",
    });
  }

  // 4. Top holder concentration ("Do a few wallets hold too much?")
  if (audit.top5HolderSharePct !== null) {
    if (audit.top5HolderSharePct <= 35) {
      checks.push({
        id: "holders",
        question: "Do a few wallets control too much of the supply?",
        status: "PASS",
        answer: `Reasonably spread — top 5 accounts hold ${audit.top5HolderSharePct.toFixed(1)}%.`,
        detail: `Largest single account holds ${audit.largestHolderSharePct?.toFixed(1) ?? "?"}% (often a DEX liquidity pool or exchange vault).`,
      });
    } else if (audit.top5HolderSharePct <= 60) {
      score -= 10;
      checks.push({
        id: "holders",
        question: "Do a few wallets control too much of the supply?",
        status: "WARN",
        answer: `Concentrated — top 5 accounts hold ${audit.top5HolderSharePct.toFixed(1)}%.`,
        detail: `Largest account holds ${audit.largestHolderSharePct?.toFixed(1) ?? "?"}%. Verify whether top holders are DEX pools, vesting vaults, or insiders.`,
      });
    } else {
      score -= 22;
      checks.push({
        id: "holders",
        question: "Do a few wallets control too much of the supply?",
        status: "FAIL",
        answer: `Heavily concentrated — top 5 accounts hold ${audit.top5HolderSharePct.toFixed(1)}%!`,
        detail: `One or a few wallets could dump heavily. Largest account alone holds ${audit.largestHolderSharePct?.toFixed(1) ?? "?"}%.`,
      });
    }
  } else {
    checks.push({
      id: "holders",
      question: "Do a few wallets control too much of the supply?",
      status: "INFO",
      answer: audit.isNativeSol ? "Native protocol asset (widely distributed)." : "Holder distribution not available right now.",
      detail: audit.isNativeSol
        ? "SOL is Solana's native gas & staking asset."
        : "Public RPC holder list did not return within timeout.",
    });
  }

  // 5. Pool age & trading balance ("Is this brand new or rushing to sell?")
  const ageDays = market.topPool?.ageDays ?? null;
  const buys = market.topPool?.buys24h ?? 0;
  const sells = market.topPool?.sells24h ?? 0;
  const totalTx = buys + sells;
  const buyPct = totalTx > 0 ? Math.round((buys / totalTx) * 100) : 50;

  if (ageDays !== null && ageDays < 2) {
    score -= 22;
    checks.push({
      id: "age-flow",
      question: "Has this token survived past launch day, and how are people trading it?",
      status: "FAIL",
      answer: `Brand-new pool (${ageDays < 1 ? "under 24 hours" : `${ageDays.toFixed(1)} days`} old).`,
      detail: `Most newly launched Solana tokens lose liquidity within 48 hours. 24h flow: ${buys.toLocaleString()} buys vs ${sells.toLocaleString()} sells (${buyPct}% buys).`,
    });
  } else if (ageDays !== null && ageDays < 14) {
    score -= 10;
    checks.push({
      id: "age-flow",
      question: "Has this token survived past launch day, and how are people trading it?",
      status: "WARN",
      answer: `Young pool (${ageDays.toFixed(0)} days old) — ${buyPct}% buys today.`,
      detail: `24h activity on top pool: ${buys.toLocaleString()} buys vs ${sells.toLocaleString()} sells.`,
    });
  } else {
    checks.push({
      id: "age-flow",
      question: "Has this token survived past launch day, and how are people trading it?",
      status: "PASS",
      answer:
        ageDays !== null
          ? `Established pool (${Math.round(ageDays)} days old) — ${buyPct}% buys today.`
          : `Active established market — ${buyPct}% buys today.`,
      detail: `24h activity on top pool: ${buys.toLocaleString()} buys vs ${sells.toLocaleString()} sells.`,
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let verdict: SafetyVerdict = "SAFE";
  let verdictHeadline = "Safe to Use";
  let verdictSummary = `${market.symbol} passed our onchain safety and liquidity checks. You can buy, pay, or cash back out cleanly for everyday amounts.`;

  if (hardRedFlags >= 1 || score < 50) {
    verdict = "AVOID";
    verdictHeadline = "High Risk — Be Very Careful";
    verdictSummary = `${market.symbol} failed one or more critical safety checks (active creator control or very thin cash liquidity). Avoid putting everyday money into this token.`;
  } else if (score < 80) {
    verdict = "CAUTION";
    verdictHeadline = "Check Carefully Before Buying";
    verdictSummary = `${market.symbol} has no fatal red flags, but shows moderate liquidity, holder concentration, or a young pool age. Stick to small amounts.`;
  }

  const effectiveDepth = Math.max(market.topPool?.reserveUsd ?? 0, cleanLiq * 0.6);
  const buyCosts: BuyCostEstimate[] = [50, 250, 1000].map((clipUsd) => {
    const pct = estimateConstantProductImpactPct(clipUsd, effectiveDepth);
    const lossUsd = Number(((clipUsd * pct) / 100).toFixed(2));
    const clipVerdict =
      pct < 0.2 ? "Negligible cost" : pct < 1.0 ? "Small spread" : pct < 3.0 ? "Noticeable slippage" : "Expensive to enter";
    return {
      clipUsd,
      estimatedSlippagePct: pct,
      estimatedLossUsd: lossUsd,
      verdict: clipVerdict,
    };
  });

  return {
    query,
    mint: market.mint,
    symbol: market.symbol,
    name: market.name,
    priceUsd: market.priceUsd,
    priceChange24hPct: market.topPool?.priceChange24hPct ?? 0,
    verdict,
    verdictHeadline,
    verdictSummary,
    safetyScore: score,
    checks,
    buyCosts,
    marketStats: {
      cleanLiquidityUsd: cleanLiq,
      volume24hUsd: vol24h,
      buys24h: buys,
      sells24h: sells,
      poolAgeDays: ageDays,
      topDex: market.topPool?.dex ?? null,
      topPoolAddress: market.topPool?.poolAddress ?? null,
      fdvUsd: market.fdvUsd,
    },
    onchainAudit: audit,
    links: {
      solscan: `https://solscan.io/token/${encodeURIComponent(market.mint)}`,
      geckoTerminal: `https://www.geckoterminal.com/solana/tokens/${encodeURIComponent(market.mint)}`,
    },
    fetchedAt: new Date().toISOString(),
    attribution: "Data by CoinGecko API",
    dataSource: `${market.source} + Solana Mainnet RPC`,
  };
}
