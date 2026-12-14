// Offline demo: no API keys, no network. Replays a token whose liquidity collapses, prints the alert
// as Telegram would show it, then builds the "paper value vs. realistic exit" portfolio and wallet card.
import { mkdirSync, writeFileSync } from "node:fs";
import { renderCardPng, renderTokenCardPng } from "./card";
import { config } from "./config";
import { openDb, Store } from "./db";
import { NoopLikeLLM } from "./demo-llm";
import { estimateExit } from "./exit";
import { buildHeadline, suggestedAction, writeExplanation } from "./explain";
import { renderAlert, renderPortfolio, renderVerdict } from "./format";
import { buildPortfolioFromPositions, type PositionView } from "./portfolio";
import { evaluateRules } from "./rules";
import { buildVerdictFromFacts } from "./scout";
import type { AlertPayload, Snapshot } from "./types";

const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const store = new Store(openDb(":memory:"));
const MINT = "DemoMint1111111111111111111111111111111111";
const t0 = 1_800_000_000;
const snap = (ts: number, liq: number, vol: number): Snapshot => ({
  mint: MINT, ts, symbol: "DEMO", name: "Demo Token", priceUsd: 0.002, liquidityUsd: liq, volume24hUsd: vol,
  fdvUsd: 2_000_000, top4Pct: 38, mintAuthority: null, freezeAuthority: null, authorityKnown: true,
});

// A quiet token for 3 hours, then the pool drains.
for (let m = 0; m <= 180; m += 5) store.insertSnapshot(snap(t0 + m * 60, 120_000, 90_000));
const now = t0 + 185 * 60;
const current = snap(now, 45_600, 31_000);
store.insertSnapshot(current);

const th = config.rules;
const hits = evaluateRules({
  current,
  liq3h: store.baseline(MINT, now, th.liquidityWindowSec),
  vol24h: store.baseline(MINT, now, th.volumeWindowSec),
  conc24h: store.baseline(MINT, now, th.concentrationWindowSec),
  prevAuthority: store.lastKnownAuthority(MINT, now),
});

console.log(`Rules fired: ${hits.map((h) => `${h.rule}/${h.severity}`).join(", ") || "none"}\n`);
for (const hit of hits) {
  const headline = buildHeadline(hit, "DEMO");
  const alert: AlertPayload = {
    version: 1, id: "demo", chatId: 1, target: { kind: "wallet", address: "DemoWallet" },
    token: { mint: MINT, symbol: "DEMO", name: "Demo Token" }, rule: hit.rule, severity: hit.severity,
    windowSec: hit.windowSec, before: hit.before, after: hit.after, changePct: hit.changePct,
    position: { amount: 950_000, valueUsd: 1_900, shareOfLiquidity: (1_900 / 45_600) * 100 },
    exit: estimateExit(1_900, 45_600),
    headline, explanation: await writeExplanation(new NoopLikeLLM(), hit, "DEMO", headline),
    suggestedAction: suggestedAction(hit), source: "CoinGecko", createdAt: now,
  };
  console.log(strip(renderAlert(alert)));
  console.log("\n--------------------------------\n");
}

// Paper value vs. realistic exit value
const pos = (symbol: string, valueUsd: number, liquidityUsd: number): PositionView => ({
  mint: `${symbol}Mint`, symbol, valueUsd, liquidityUsd, exit: estimateExit(valueUsd, liquidityUsd),
});
const portfolio = buildPortfolioFromPositions("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", [
  pos("BONKISH", 2_400, 38_000),
  pos("WIFHAT", 1_150, 210_000),
  pos("MOONCAT", 640, 9_500),
  pos("PEPEZ", 310, 520_000),
  pos("TAILCO", 150, 4_100),
]);
console.log(strip(renderPortfolio(portfolio)));
mkdirSync("data", { recursive: true });
writeFileSync("data/demo-card.png", renderCardPng(portfolio));
writeFileSync(
  "data/demo-token-card.png",
  renderTokenCardPng(
    buildVerdictFromFacts({
      mint: MINT, symbol: "DEMO", name: "Demo Token", liquidityUsd: 25_700, volume24hUsd: 584_100, fdvUsd: 1_400_000,
      top4Pct: 34, mintAuthority: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", freezeAuthority: null,
      authorityKnown: true, oldestPoolAgeDays: 2,
    }),
  ),
);
console.log("\nCards written to data/demo-card.png and data/demo-token-card.png\n--------------------------------\n");

console.log(
  strip(
    renderVerdict(
      buildVerdictFromFacts({
        mint: MINT, symbol: "DEMO", name: "Demo Token", liquidityUsd: 45_600, volume24hUsd: 31_000, fdvUsd: 2_000_000,
        top4Pct: 38, mintAuthority: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", freezeAuthority: null,
        authorityKnown: true, oldestPoolAgeDays: 3.2,
      }),
    ),
  ),
);
