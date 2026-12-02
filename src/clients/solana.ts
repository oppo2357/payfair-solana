import {
  RecipientVerification,
  ReceiptVerificationResult,
  SOL_MINT,
  SolanaMintAudit,
} from "../types.js";

const DEFAULT_RPC_URL = "https://api.mainnet-beta.solana.com";
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIG_BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{64,100}$/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<{ result: T; slot: number | null }> {
  const rpcUrl = (process.env.SOLANA_RPC_URL || DEFAULT_RPC_URL).trim();
  let lastError: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 && i < 2) {
        await sleep(900 * (i + 1));
        continue;
      }
      if (!res.ok) {
        throw new Error(`Solana RPC HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        result?: T;
        error?: { code: number; message: string };
      };
      if (json.error) {
        throw new Error(`Solana RPC ${json.error.code}: ${json.error.message}`);
      }
      const contextSlot =
        json.result &&
        typeof json.result === "object" &&
        "context" in json.result &&
        typeof (json.result as { context?: { slot?: number } }).context?.slot === "number"
          ? ((json.result as { context: { slot: number } }).context.slot)
          : null;
      return { result: json.result as T, slot: contextSlot };
    } catch (err) {
      lastError = err;
      if (i < 2) await sleep(600 * (i + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function isValidSolanaAddress(address: string): boolean {
  return BASE58_RE.test(address.trim());
}

export async function verifyRecipientWallet(address: string): Promise<RecipientVerification> {
  const trimmed = address.trim();
  if (!isValidSolanaAddress(trimmed)) {
    return {
      address: trimmed,
      validBase58: false,
      activeOnMainnet: false,
      solBalance: null,
      note: "This does not look like a valid Solana wallet address (expected 32–44 base58 characters).",
    };
  }

  try {
    const { result } = await rpcCall<{ value: number }>("getBalance", [trimmed, { commitment: "confirmed" }]);
    const lamports = Number(result?.value ?? 0);
    const solBalance = lamports / 1e9;
    return {
      address: trimmed,
      validBase58: true,
      activeOnMainnet: lamports > 0,
      solBalance,
      note:
        lamports > 0
          ? `Verified active Solana Mainnet wallet (${solBalance.toFixed(3)} SOL balance).`
          : "Valid Solana address format, currently 0 SOL on Mainnet (fresh wallet — double-check with merchant).",
    };
  } catch {
    return {
      address: trimmed,
      validBase58: true,
      activeOnMainnet: false,
      solBalance: null,
      note: "Valid Solana address format (live Mainnet RPC balance check temporarily rate-limited).",
    };
  }
}

interface ParsedMintAccount {
  value: {
    data?: {
      parsed?: {
        type?: string;
        info?: {
          decimals?: number;
          supply?: string;
          mintAuthority?: string | null;
          freezeAuthority?: string | null;
        };
      };
    };
  } | null;
}

interface LargestAccountsResp {
  value?: Array<{
    address: string;
    uiAmount: number | null;
    uiAmountString?: string;
  }>;
}

export async function auditSolanaMint(mint: string): Promise<SolanaMintAudit> {
  if (mint === SOL_MINT) {
    return {
      mint,
      exists: true,
      isNativeSol: true,
      decimals: 9,
      supplyUi: null,
      mintAuthorityRevoked: true,
      freezeAuthorityRevoked: true,
      top5HolderSharePct: null,
      largestHolderSharePct: null,
      holderCountSampled: 0,
      rpcSlot: null,
      note: "Native SOL (wrapped SOL mint) — protocol-level asset with no central creator freeze or mint key.",
    };
  }

  if (!isValidSolanaAddress(mint)) {
    return {
      mint,
      exists: false,
      isNativeSol: false,
      decimals: null,
      supplyUi: null,
      mintAuthorityRevoked: null,
      freezeAuthorityRevoked: null,
      top5HolderSharePct: null,
      largestHolderSharePct: null,
      holderCountSampled: 0,
      rpcSlot: null,
      note: "Invalid Solana mint address format.",
    };
  }

  let decimals: number | null = null;
  let supplyUi: number | null = null;
  let mintAuthorityRevoked: boolean | null = null;
  let freezeAuthorityRevoked: boolean | null = null;
  let exists = false;
  let rpcSlot: number | null = null;

  try {
    const accountCall = await rpcCall<ParsedMintAccount>("getAccountInfo", [
      mint,
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    rpcSlot = accountCall.slot;
    const info = accountCall.result?.value?.data?.parsed?.info;
    if (info) {
      exists = true;
      decimals = typeof info.decimals === "number" ? info.decimals : null;
      if (info.supply && decimals !== null) {
        supplyUi = Number(info.supply) / Math.pow(10, decimals);
      }
      mintAuthorityRevoked = info.mintAuthority === null;
      freezeAuthorityRevoked = info.freezeAuthority === null;
    }
  } catch {
    return {
      mint,
      exists: true,
      isNativeSol: false,
      decimals: null,
      supplyUi: null,
      mintAuthorityRevoked: null,
      freezeAuthorityRevoked: null,
      top5HolderSharePct: null,
      largestHolderSharePct: null,
      holderCountSampled: 0,
      rpcSlot: null,
      note: "Solana Mainnet RPC temporarily busy; onchain authority check unavailable.",
    };
  }

  let top5HolderSharePct: number | null = null;
  let largestHolderSharePct: number | null = null;
  let holderCountSampled = 0;

  if (exists && supplyUi && supplyUi > 0) {
    try {
      await sleep(250);
      const largestCall = await rpcCall<LargestAccountsResp>("getTokenLargestAccounts", [
        mint,
        { commitment: "confirmed" },
      ]);
      const accounts = largestCall.result?.value ?? [];
      holderCountSampled = accounts.length;
      if (accounts.length > 0) {
        const amounts = accounts.map((a) => Number(a.uiAmount ?? a.uiAmountString ?? 0) || 0);
        const top1 = amounts[0] ?? 0;
        const top5 = amounts.slice(0, 5).reduce((s, v) => s + v, 0);
        largestHolderSharePct = Number(Math.min(100, (top1 / supplyUi) * 100).toFixed(2));
        top5HolderSharePct = Number(Math.min(100, (top5 / supplyUi) * 100).toFixed(2));
      }
    } catch {
      // Optional holder enrichment — do not fail audit if public RPC throttles getTokenLargestAccounts
    }
  }

  return {
    mint,
    exists,
    isNativeSol: false,
    decimals,
    supplyUi,
    mintAuthorityRevoked,
    freezeAuthorityRevoked,
    top5HolderSharePct,
    largestHolderSharePct,
    holderCountSampled,
    rpcSlot,
  };
}

export async function verifySolanaPaymentReceipt(signature: string): Promise<ReceiptVerificationResult> {
  const trimmed = signature.trim();
  const solscanUrl = `https://solscan.io/tx/${encodeURIComponent(trimmed)}`;
  if (!SIG_BASE58_RE.test(trimmed)) {
    return {
      signature: trimmed,
      confirmed: false,
      slot: null,
      blockTimeIso: null,
      status: "NOT_FOUND",
      feeSol: null,
      summary: "That does not look like a valid Solana transaction signature.",
      solscanUrl,
    };
  }

  try {
    const { result } = await rpcCall<{
      slot?: number;
      blockTime?: number | null;
      meta?: { err: unknown; fee?: number };
    } | null>("getTransaction", [
      trimmed,
      { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" },
    ]);

    if (!result) {
      return {
        signature: trimmed,
        confirmed: false,
        slot: null,
        blockTimeIso: null,
        status: "NOT_FOUND",
        feeSol: null,
        summary: "Transaction not found on Solana Mainnet yet. Wait a few seconds and try again.",
        solscanUrl,
      };
    }

    const failed = Boolean(result.meta?.err);
    const feeSol = typeof result.meta?.fee === "number" ? result.meta.fee / 1e9 : null;
    const blockTimeIso = result.blockTime ? new Date(result.blockTime * 1000).toISOString() : null;
    return {
      signature: trimmed,
      confirmed: !failed,
      slot: result.slot ?? null,
      blockTimeIso,
      status: failed ? "FAILED" : "CONFIRMED",
      feeSol,
      summary: failed
        ? "This Solana transaction failed onchain — payment was NOT settled."
        : `Confirmed on Solana Mainnet (slot ${result.slot?.toLocaleString("en-US") ?? "unknown"}). Network fee was ${feeSol !== null ? `${feeSol.toFixed(6)} SOL` : "under $0.01"}.`,
      solscanUrl,
    };
  } catch (err) {
    return {
      signature: trimmed,
      confirmed: false,
      slot: null,
      blockTimeIso: null,
      status: "NOT_FOUND",
      feeSol: null,
      summary: `Could not reach Solana Mainnet RPC: ${err instanceof Error ? err.message : String(err)}`,
      solscanUrl,
    };
  }
}
