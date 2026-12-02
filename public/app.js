(function () {
  let sessionApiKey = "";
  let selectedToken = "SOL";
  let lastQuote = null;
  let lastSafetyReport = null;
  let safetyLoadedOnce = false;

  const $ = (id) => document.getElementById(id);

  function apiHeaders() {
    const h = { "Content-Type": "application/json" };
    if (sessionApiKey) h["X-CoinGecko-Api-Key"] = sessionApiKey;
    return h;
  }

  function formatUsd(n) {
    if (n == null || !Number.isFinite(n)) return "—";
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    if (n >= 1) return `$${n.toFixed(2)}`;
    if (n >= 0.01) return `$${n.toFixed(4)}`;
    return `$${n.toFixed(6)}`;
  }

  function switchMode(mode) {
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    $("panel-pay").classList.toggle("active", mode === "pay");
    $("panel-check").classList.toggle("active", mode === "check");

    if (mode === "check" && !safetyLoadedOnce) {
      safetyLoadedOnce = true;
      runSafetyCheck($("safety-query").value || "JUP");
    }
  }

  function renderTokenChips(tokens) {
    const wrap = $("token-chips");
    wrap.innerHTML = "";
    tokens.forEach((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip-btn" + (t.symbol === selectedToken ? " selected" : "");
      btn.textContent = t.symbol;
      btn.dataset.symbol = t.symbol;
      btn.addEventListener("click", () => {
        selectedToken = t.symbol;
        $("custom-token").value = "";
        updateChipSelection();
        fetchQuote();
      });
      wrap.appendChild(btn);
    });
  }

  function updateChipSelection() {
    const custom = $("custom-token").value.trim();
    document.querySelectorAll("#token-chips .chip-btn").forEach((btn) => {
      btn.classList.toggle("selected", !custom && btn.dataset.symbol === selectedToken);
    });
  }

  function renderFreshLaunchChips(samples) {
    const wrap = $("fresh-launch-chips");
    wrap.innerHTML = "";
    if (!samples || !samples.length) {
      wrap.textContent = "Loading live launches...";
      return;
    }
    samples.slice(0, 3).forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip-btn fresh";
      const ageTxt = s.ageMinutes != null ? ` · ${s.ageMinutes}m` : "";
      btn.textContent = `${s.symbol}${ageTxt}`;
      btn.title = `Check freshly launched Solana token ${s.poolName} (${s.mint})`;
      btn.addEventListener("click", () => {
        $("safety-query").value = s.mint;
        runSafetyCheck(s.mint);
      });
      wrap.appendChild(btn);
    });
  }

  async function fetchQuote() {
    const errEl = $("quote-error");
    errEl.classList.add("hidden");
    const submitBtn = $("quote-submit-btn");
    submitBtn.disabled = true;

    const tokenInput = $("custom-token").value.trim() || selectedToken;
    const payload = {
      fiatAmount: Number($("fiat-amount").value),
      fiatCurrency: $("fiat-currency").value,
      token: tokenInput,
      merchantLabel: $("merchant-label").value.trim(),
      memo: $("payment-memo").value.trim(),
      recipient: $("recipient-wallet").value.trim(),
    };

    try {
      const res = await fetch("/api/quote", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create quote");
      lastQuote = data;
      renderQuote(data);
    } catch (err) {
      errEl.textContent = err.message || String(err);
      errEl.classList.remove("hidden");
    } finally {
      submitBtn.disabled = false;
    }
  }

  function renderQuote(q) {
    $("quote-loading").classList.add("hidden");
    $("quote-ready").classList.remove("hidden");

    const banner = $("readiness-banner");
    banner.className = `readiness-banner ${q.readiness}`;
    $("readiness-badge").textContent =
      q.readiness === "READY" ? "READY" : q.readiness === "CAUTION" ? "BUFFER" : "THIN POOL";
    $("readiness-title").textContent = q.readinessHeadline;
    $("readiness-detail").textContent = q.readinessDetail;

    $("quote-token-amount").textContent = `${q.tokenAmountDisplay} ${q.payToken.symbol}`;
    $("quote-fiat-breakdown").textContent =
      `For ${q.fiatSymbol}${Number(q.fiatAmount).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${q.fiatCurrency} · 1 ${q.payToken.symbol} = ${formatUsd(q.payToken.priceUsd)}`;

    $("qr-container").innerHTML = q.qrSvg;

    $("fact-usdc").textContent = `$${q.settlementUsdc.toFixed(2)} USDC`;
    $("fact-fx").textContent = `1 USD = ${q.fiatSymbol}${q.fxRateFiatPerUsd.toFixed(q.fxRateFiatPerUsd >= 50 ? 2 : 4)} ${q.fiatCurrency}`;
    $("fact-impact").textContent =
      q.payToken.symbol === "USDC"
        ? "0.00% (Direct USDC)"
        : `${q.estimatedSwapImpactPct < 0.01 ? "<0.01%" : q.estimatedSwapImpactPct.toFixed(2) + "%"} (+${q.slippageBufferPct.toFixed(2)}% buffer)`;
    $("fact-liquidity").textContent = formatUsd(q.effectiveLiquidityUsd);
    $("fact-wallet").textContent = q.recipient.activeOnMainnet
      ? `Active (${q.recipient.solBalance.toFixed(2)} SOL)`
      : q.recipient.validBase58
        ? "Valid address (0 SOL)"
        : "Invalid address";

    $("quote-source").textContent = `${q.attribution} · ${q.dataSource}`;
    $("quote-expiry").textContent = `Valid ~3 min`;
  }

  async function runSafetyCheck(query) {
    const q = (query || "").trim();
    if (!q) return;
    $("safety-error").classList.add("hidden");
    $("safety-loading").classList.remove("hidden");
    $("safety-report").classList.add("hidden");
    $("safety-submit-btn").disabled = true;

    try {
      const res = await fetch(`/api/safety?q=${encodeURIComponent(q)}`, {
        headers: sessionApiKey ? { "X-CoinGecko-Api-Key": sessionApiKey } : {},
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Safety check failed");
      lastSafetyReport = data;
      renderSafetyReport(data);
    } catch (err) {
      $("safety-error").textContent = err.message || String(err);
      $("safety-error").classList.remove("hidden");
    } finally {
      $("safety-loading").classList.add("hidden");
      $("safety-submit-btn").disabled = false;
    }
  }

  function renderSafetyReport(r) {
    $("safety-report").classList.remove("hidden");

    const banner = $("verdict-banner");
    banner.className = `verdict-top ${r.verdict}`;
    $("safety-token-meta").textContent = `${r.name} (${r.symbol}) · ${r.mint.slice(0, 6)}...${r.mint.slice(-4)}`;
    $("safety-verdict-title").textContent = r.verdictHeadline;
    $("safety-verdict-summary").textContent = r.verdictSummary;
    $("safety-score").textContent = String(r.safetyScore);

    const list = $("safety-checks");
    list.innerHTML = "";
    r.checks.forEach((c) => {
      const div = document.createElement("div");
      div.className = "qa-item";
      const label = c.status === "PASS" ? "SAFE" : c.status === "WARN" ? "CAUTION" : c.status === "FAIL" ? "RISK" : "NOTE";
      div.innerHTML = `
        <div class="qa-head">
          <div class="qa-q"></div>
          <span class="status-tag ${c.status}">${label}</span>
        </div>
        <div class="qa-answer"></div>
        <div class="qa-detail"></div>
      `;
      div.querySelector(".qa-q").textContent = c.question;
      div.querySelector(".qa-answer").textContent = c.answer;
      div.querySelector(".qa-detail").textContent = c.detail;
      list.appendChild(div);
    });

    $("cost-symbol").textContent = r.symbol;
    const costWrap = $("buy-costs");
    costWrap.innerHTML = "";
    r.buyCosts.forEach((b) => {
      const row = document.createElement("div");
      row.className = "cost-row";
      row.innerHTML = `
        <div class="cost-clip">Buy $${b.clipUsd.toLocaleString("en-US")}</div>
        <div class="cost-meta">
          <div class="cost-pct">~$${b.estimatedLossUsd.toFixed(2)} (${b.estimatedSlippagePct.toFixed(2)}%)</div>
          <div class="cost-verdict"></div>
        </div>
      `;
      row.querySelector(".cost-verdict").textContent = b.verdict;
      costWrap.appendChild(row);
    });

    $("snap-dex").textContent = r.marketStats.topDex ? r.marketStats.topDex.toUpperCase() : "SOLANA DEX";
    $("snap-price").textContent = formatUsd(r.priceUsd);
    const ch = Number(r.priceChange24hPct || 0);
    $("snap-change").textContent = `${ch >= 0 ? "+" : ""}${ch.toFixed(2)}%`;
    $("snap-liq").textContent = formatUsd(r.marketStats.cleanLiquidityUsd);
    $("snap-vol").textContent = formatUsd(r.marketStats.volume24hUsd);
    $("snap-tx").textContent = `${r.marketStats.buys24h.toLocaleString()} / ${r.marketStats.sells24h.toLocaleString()}`;
    $("snap-age").textContent =
      r.marketStats.poolAgeDays != null
        ? r.marketStats.poolAgeDays < 1
          ? "Under 24 hours"
          : `${Math.round(r.marketStats.poolAgeDays)} days`
        : "Established";

    $("safety-source").textContent = `${r.attribution} · ${r.dataSource}`;
    $("link-solscan").href = r.links.solscan;
    $("link-gecko").href = r.links.geckoTerminal;
  }

  async function verifyReceipt(e) {
    e.preventDefault();
    const sig = $("receipt-sig").value.trim();
    if (!sig) return;
    const box = $("receipt-result");
    box.className = "receipt-result";
    box.textContent = "Checking Solana Mainnet...";
    box.classList.remove("hidden");
    try {
      const res = await fetch(`/api/receipt?sig=${encodeURIComponent(sig)}`);
      const data = await res.json();
      box.className = `receipt-result ${data.confirmed ? "confirmed" : data.status === "FAILED" ? "failed" : ""}`;
      box.innerHTML = `<span></span> <a href="${data.solscanUrl}" target="_blank" rel="noopener noreferrer" style="font-weight:700;color:inherit;margin-left:6px;">Solscan ↗</a>`;
      box.querySelector("span").textContent = data.summary;
    } catch (err) {
      box.className = "receipt-result failed";
      box.textContent = err.message || String(err);
    }
  }

  function copyWithFeedback(btn, text, defaultLabel) {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      btn.textContent = "Copied!";
      setTimeout(() => {
        btn.textContent = defaultLabel;
      }, 1600);
    });
  }

  async function bootstrap() {
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchMode(btn.dataset.mode));
    });

    $("quote-form").addEventListener("submit", (e) => {
      e.preventDefault();
      fetchQuote();
    });

    $("custom-token").addEventListener("input", updateChipSelection);
    $("fiat-currency").addEventListener("change", () => fetchQuote());

    $("preset-tokyo-btn").addEventListener("click", () => {
      $("fiat-amount").value = "2800";
      $("fiat-currency").value = "JPY";
      $("merchant-label").value = "Shibuya Ramen Bar";
      $("payment-memo").value = "Tonkotsu Ramen + Gyoza";
      selectedToken = "BONK";
      $("custom-token").value = "";
      updateChipSelection();
      fetchQuote();
    });

    $("preset-manila-btn").addEventListener("click", () => {
      $("fiat-amount").value = "1200";
      $("fiat-currency").value = "PHP";
      $("merchant-label").value = "Makati Coffee Roasters";
      $("payment-memo").value = "Single-origin beans 500g";
      selectedToken = "JUP";
      $("custom-token").value = "";
      updateChipSelection();
      fetchQuote();
    });

    $("copy-uri-btn").addEventListener("click", () => {
      if (lastQuote) copyWithFeedback($("copy-uri-btn"), lastQuote.solanaPayUri, "Copy Solana Pay Link");
    });

    $("copy-blink-btn").addEventListener("click", () => {
      if (lastQuote) copyWithFeedback($("copy-blink-btn"), lastQuote.blinkActionUrl, "Copy Blink Action URL");
    });

    $("receipt-form").addEventListener("submit", verifyReceipt);

    $("safety-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runSafetyCheck($("safety-query").value);
    });

    document.querySelectorAll("[data-check]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("safety-query").value = btn.dataset.check;
        runSafetyCheck(btn.dataset.check);
      });
    });

    $("use-in-pay-btn").addEventListener("click", () => {
      if (!lastSafetyReport) return;
      $("custom-token").value = lastSafetyReport.mint;
      updateChipSelection();
      switchMode("pay");
      fetchQuote();
    });

    // API Key modal
    $("open-key-btn").addEventListener("click", () => $("key-modal").classList.remove("hidden"));
    $("close-key-btn").addEventListener("click", () => $("key-modal").classList.add("hidden"));
    $("save-key-btn").addEventListener("click", () => {
      sessionApiKey = $("cg-key-input").value.trim();
      $("open-key-btn").textContent = sessionApiKey ? "Pro Key Active" : "API Key";
      $("key-modal").classList.add("hidden");
      fetchQuote();
    });
    $("clear-key-btn").addEventListener("click", () => {
      sessionApiKey = "";
      $("cg-key-input").value = "";
      $("open-key-btn").textContent = "API Key";
      $("key-modal").classList.add("hidden");
    });

    try {
      const res = await fetch("/api/bootstrap");
      const data = await res.json();
      renderTokenChips(data.tokens || []);
      renderFreshLaunchChips(data.freshLaunches || []);
      if (data.fx) {
        $("fx-stamp").textContent = `SOL $${data.fx.solPriceUsd.toFixed(2)} · Live CoinGecko FX`;
      }
      if (data.defaultRecipient && !$("recipient-wallet").value) {
        $("recipient-wallet").value = data.defaultRecipient;
      }
    } catch {
      $("fx-stamp").textContent = "Live CoinGecko API";
    }

    await fetchQuote();
  }

  bootstrap();
})();
