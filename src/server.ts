import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchFreshLaunchSamples,
  fetchFxRates,
  fetchTokenMarketSnapshot,
  resolveQueryToMint,
} from "./clients/coingecko.js";
import {
  auditSolanaMint,
  isValidSolanaAddress,
  verifyRecipientWallet,
  verifySolanaPaymentReceipt,
} from "./clients/solana.js";
import { buildPaymentQuote } from "./engine/checkout.js";
import { evaluateTokenSafety } from "./engine/safetyCheck.js";
import {
  FiatCurrency,
  POPULAR_SOLANA_TOKENS,
  SUPPORTED_FIATS,
} from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.basename(path.resolve(__dirname, "..")) === "dist"
  ? path.resolve(__dirname, "../..")
  : path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const ACTIONS_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-CoinGecko-Api-Key",
  "X-Action-Version": "2.1.3",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...ACTIONS_CORS_HEADERS,
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

async function readBodyJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 64 * 1024) throw new Error("Request body too large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function getHeaderApiKey(req: http.IncomingMessage): string | undefined {
  const v = req.headers["x-coingecko-api-key"];
  if (typeof v === "string" && v.trim()) return v.trim();
  return undefined;
}

function getOrigin(req: http.IncomingMessage): string {
  const proto = (req.headers["x-forwarded-proto"] as string) || "http";
  const host = req.headers.host || `localhost:${process.env.PORT || 3110}`;
  return `${proto}://${host}`;
}

async function serveStatic(res: http.ServerResponse, pathname: string): Promise<void> {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }
  try {
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
    });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "Not found" });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const method = req.method || "GET";
    if (method === "OPTIONS") {
      res.writeHead(204, ACTIONS_CORS_HEADERS);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", getOrigin(req));
    const pathname = url.pathname;
    const apiKey = getHeaderApiKey(req);

    if (pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "payfair-solana",
        timestamp: new Date().toISOString(),
        attribution: "Data by CoinGecko API",
      });
      return;
    }

    if (pathname === "/actions.json") {
      sendJson(res, 200, {
        rules: [
          { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
        ],
      });
      return;
    }

    if (pathname === "/api/bootstrap" && method === "GET") {
      const [fx, freshLaunches] = await Promise.all([
        fetchFxRates(apiKey),
        fetchFreshLaunchSamples(apiKey).catch(() => []),
      ]);
      sendJson(res, 200, {
        fiats: Object.values(SUPPORTED_FIATS),
        tokens: POPULAR_SOLANA_TOKENS,
        fx,
        freshLaunches,
        defaultRecipient: "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
        attribution: "Data by CoinGecko API",
      });
      return;
    }

    if (pathname === "/api/quote" && method === "POST") {
      const body = await readBodyJson(req);
      const fiatCurrency = String(body.fiatCurrency || "EUR").toUpperCase() as FiatCurrency;
      const fiatAmount = Number(body.fiatAmount ?? 18.5);
      const tokenQuery = String(body.token || "SOL").trim();
      const recipientAddr = String(body.recipient || "").trim();
      const merchantLabel = String(body.merchantLabel || "Café Sol").trim();
      const memo = String(body.memo || "Counter Checkout").trim();

      if (!SUPPORTED_FIATS[fiatCurrency]) {
        sendJson(res, 400, { error: `Unsupported currency: ${fiatCurrency}` });
        return;
      }
      if (!Number.isFinite(fiatAmount) || fiatAmount <= 0 || fiatAmount > 1_000_000) {
        sendJson(res, 400, { error: "Please enter a payment amount between 0.01 and 1,000,000." });
        return;
      }
      if (!isValidSolanaAddress(recipientAddr)) {
        sendJson(res, 400, {
          error: "Please enter a valid Solana merchant wallet address (32–44 base58 characters).",
        });
        return;
      }

      const resolved = await resolveQueryToMint(tokenQuery, apiKey);
      const [fx, market, recipient, audit] = await Promise.all([
        fetchFxRates(apiKey),
        fetchTokenMarketSnapshot(resolved.mint, apiKey),
        verifyRecipientWallet(recipientAddr),
        auditSolanaMint(resolved.mint),
      ]);

      const preset = POPULAR_SOLANA_TOKENS.find((t) => t.mint === resolved.mint);
      const decimals = audit.decimals ?? preset?.decimals ?? 6;
      const quote = await buildPaymentQuote({
        merchantLabel,
        memo,
        recipient,
        fiatCurrency,
        fiatAmount,
        fx,
        tokenMarket: market,
        tokenDecimals: decimals,
        baseUrl: getOrigin(req),
      });

      sendJson(res, 200, quote);
      return;
    }

    if (pathname === "/api/safety" && method === "GET") {
      const q = (url.searchParams.get("q") || "").trim();
      if (!q) {
        sendJson(res, 400, { error: "Enter a token symbol (e.g. JUP, BONK) or Solana mint address." });
        return;
      }
      const resolved = await resolveQueryToMint(q, apiKey);
      const [market, audit] = await Promise.all([
        fetchTokenMarketSnapshot(resolved.mint, apiKey),
        auditSolanaMint(resolved.mint),
      ]);
      const report = evaluateTokenSafety(q, market, audit);
      sendJson(res, 200, report);
      return;
    }

    if (pathname === "/api/receipt" && method === "GET") {
      const sig = (url.searchParams.get("sig") || "").trim();
      if (!sig) {
        sendJson(res, 400, { error: "Paste a Solana transaction signature to verify settlement." });
        return;
      }
      const receipt = await verifySolanaPaymentReceipt(sig);
      sendJson(res, 200, receipt);
      return;
    }

    if (pathname === "/api/actions/pay" && method === "GET") {
      const to = (url.searchParams.get("to") || "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg").trim();
      const amount = Number(url.searchParams.get("amount") || "18.5");
      const currency = (url.searchParams.get("currency") || "EUR").toUpperCase() as FiatCurrency;
      const token = (url.searchParams.get("token") || "SOL").trim();
      const label = (url.searchParams.get("label") || "PayFair Merchant").trim();
      const memo = (url.searchParams.get("memo") || "Checkout").trim();

      const resolved = await resolveQueryToMint(token, apiKey);
      const [fx, market, recipient, audit] = await Promise.all([
        fetchFxRates(apiKey),
        fetchTokenMarketSnapshot(resolved.mint, apiKey),
        verifyRecipientWallet(to),
        auditSolanaMint(resolved.mint),
      ]);
      const preset = POPULAR_SOLANA_TOKENS.find((t) => t.mint === resolved.mint);
      const quote = await buildPaymentQuote({
        merchantLabel: label,
        memo,
        recipient,
        fiatCurrency: SUPPORTED_FIATS[currency] ? currency : "USD",
        fiatAmount: Number.isFinite(amount) && amount > 0 ? amount : 10,
        fx,
        tokenMarket: market,
        tokenDecimals: audit.decimals ?? preset?.decimals ?? 6,
        baseUrl: getOrigin(req),
      });

      sendJson(res, 200, {
        type: "action",
        icon: `${getOrigin(req)}/icon.svg`,
        title: `Pay ${quote.merchantLabel} — ${quote.fiatSymbol}${quote.fiatAmount} ${quote.fiatCurrency}`,
        description: `Live CoinGecko quote: ${quote.tokenAmountDisplay} ${quote.payToken.symbol} (~$${quote.settlementUsdc.toFixed(2)} USDC). ${quote.readinessHeadline}. Data by CoinGecko API.`,
        label: `Pay ${quote.tokenAmountDisplay} ${quote.payToken.symbol}`,
        links: {
          actions: [
            {
              label: `Pay ${quote.tokenAmountDisplay} ${quote.payToken.symbol}`,
              href: quote.solanaPayUri,
            },
          ],
        },
        quote: {
          solanaPayUri: quote.solanaPayUri,
          settlementUsdc: quote.settlementUsdc,
          tokenAmountDisplay: quote.tokenAmountDisplay,
          readiness: quote.readiness,
          attribution: "Data by CoinGecko API",
        },
      });
      return;
    }

    await serveStatic(res, pathname);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected server error";
    sendJson(res, 500, { error: message });
  }
});

const PORT = Number(process.env.PORT || 3110);
server.listen(PORT, "0.0.0.0", () => {
  console.log(`PayFair Solana listening on http://localhost:${PORT} (Data by CoinGecko API)`);
});
