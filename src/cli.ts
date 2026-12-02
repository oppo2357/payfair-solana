import {
  fetchFxRates,
  fetchTokenMarketSnapshot,
  resolveQueryToMint,
} from "./clients/coingecko.js";
import { auditSolanaMint, verifyRecipientWallet } from "./clients/solana.js";
import { buildPaymentQuote } from "./engine/checkout.js";
import { evaluateTokenSafety } from "./engine/safetyCheck.js";
import { FiatCurrency, POPULAR_SOLANA_TOKENS, SUPPORTED_FIATS } from "./types.js";

function argVal(args: string[], flag: string, fallback = ""): string {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(`PayFair CLI — Everyday Solana Pay & Plain-English Token Safety (Data by CoinGecko API)

Usage:
  npm run cli -- check <SYMBOL_OR_MINT>
  npm run cli -- quote --amount <NUM> --currency <EUR|GBP|JPY|USD|...> --token <SOL|USDC|JUP|BONK|MINT> --to <SOLANA_WALLET> [--label "Coffee Shop"] [--memo "Order #42"]
`);
    return;
  }

  if (cmd === "check") {
    const query = args[1] || "JUP";
    const resolved = await resolveQueryToMint(query);
    const [market, audit] = await Promise.all([
      fetchTokenMarketSnapshot(resolved.mint),
      auditSolanaMint(resolved.mint),
    ]);
    const report = evaluateTokenSafety(query, market, audit);
    console.log(`\n=== PayFair Safety Check: ${report.name} (${report.symbol}) ===`);
    console.log(`Verdict: ${report.verdict} (${report.safetyScore}/100) — ${report.verdictHeadline}`);
    console.log(`Price: $${report.priceUsd} | Clean Liquidity: $${Math.round(report.marketStats.cleanLiquidityUsd).toLocaleString()}`);
    console.log(`Summary: ${report.verdictSummary}\n`);
    for (const c of report.checks) {
      console.log(`  [${c.status}] ${c.question}`);
      console.log(`         -> ${c.answer} (${c.detail})`);
    }
    console.log(`\nAttribution: ${report.attribution}`);
    return;
  }

  if (cmd === "quote") {
    const amount = Number(argVal(args, "--amount", "25"));
    const currency = argVal(args, "--currency", "EUR").toUpperCase() as FiatCurrency;
    const tokenQuery = argVal(args, "--token", "SOL");
    const to = argVal(args, "--to", "Vote111111111111111111111111111111111111111");
    const label = argVal(args, "--label", "PayFair Local Merchant");
    const memo = argVal(args, "--memo", "Counter Checkout");

    if (!SUPPORTED_FIATS[currency]) {
      throw new Error(`Unsupported currency "${currency}". Supported: ${Object.keys(SUPPORTED_FIATS).join(", ")}`);
    }

    const resolved = await resolveQueryToMint(tokenQuery);
    const [fx, market, recipient, audit] = await Promise.all([
      fetchFxRates(),
      fetchTokenMarketSnapshot(resolved.mint),
      verifyRecipientWallet(to),
      auditSolanaMint(resolved.mint),
    ]);
    const preset = POPULAR_SOLANA_TOKENS.find((t) => t.mint === resolved.mint);
    const decimals = audit.decimals ?? preset?.decimals ?? 6;
    const quote = await buildPaymentQuote({
      merchantLabel: label,
      memo,
      recipient,
      fiatCurrency: currency,
      fiatAmount: amount,
      fx,
      tokenMarket: market,
      tokenDecimals: decimals,
    });

    console.log(`\n=== PayFair Solana Pay Quote ===`);
    console.log(`Invoice:     ${quote.fiatSymbol}${quote.fiatAmount} ${quote.fiatCurrency} (= $${quote.settlementUsdc.toFixed(2)} USDC)`);
    console.log(`Pay Amount:  ${quote.tokenAmountDisplay} ${quote.payToken.symbol}`);
    console.log(`Readiness:   ${quote.readiness} — ${quote.readinessHeadline}`);
    console.log(`Solana Pay:  ${quote.solanaPayUri}`);
    console.log(`Attribution: ${quote.attribution}`);
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error("PayFair CLI Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
