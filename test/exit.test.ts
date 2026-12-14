import assert from "node:assert/strict";
import { test } from "node:test";
import { renderCardPng, renderCardSvg } from "../src/card";
import { estimateExit, evaluateExitCost, jupiterExitUrl } from "../src/exit";
import { buildPortfolioFromPositions } from "../src/portfolio";
import type { Snapshot } from "../src/types";

const snap = (liq: number | null, ts = 1000): Snapshot => ({
  mint: "M", ts, symbol: "T", name: "Token", priceUsd: 1, liquidityUsd: liq, volume24hUsd: 1, fdvUsd: 1,
  top4Pct: null, mintAuthority: null, freezeAuthority: null, authorityKnown: false,
});
const pos = (symbol: string, valueUsd: number, liq: number | null) => ({
  mint: symbol, symbol, valueUsd, liquidityUsd: liq, exit: estimateExit(valueUsd, liq, 0),
});

test("exit cost: $1,900 into $45,600 of liquidity is ~4% before fees", () => {
  const e = estimateExit(1_900, 45_600, 0)!;
  assert.ok(Math.abs(e.costPct - 4.0) < 0.1, `got ${e.costPct}`);
});

test("a position as big as the pool loses about half, plus the fee", () => {
  const e = estimateExit(10_000, 10_000, 30)!;
  assert.ok(e.costPct > 50 && e.costPct < 51, `got ${e.costPct}`);
});

test("missing or zero liquidity gives no estimate instead of a fake number", () => {
  assert.equal(estimateExit(100, null), null);
  assert.equal(estimateExit(100, 0), null);
  assert.equal(estimateExit(0, 1000), null);
});

test("exit-cost rule fires when the pool halves around a big position", () => {
  const hit = evaluateExitCost(20_000, snap(50_000, 2000), snap(100_000, 1000));
  assert.equal(hit?.rule, "EXIT_COST_UP");
  assert.ok((hit?.extra?.costAfterPct ?? 0) > (hit?.extra?.costBeforePct ?? 99));
});

test("exit-cost rule stays quiet for small positions and tiny moves", () => {
  assert.equal(evaluateExitCost(100, snap(200, 2000), snap(500, 1000)), null); // big jump, but < $25 extra cost
  assert.equal(evaluateExitCost(5_000, snap(98_000, 2000), snap(100_000, 1000)), null); // < 5 points
  assert.equal(evaluateExitCost(5_000, snap(50_000, 2000), snap(100_000, 1000)), null); // halved pool, but only ~4 points and < 10% cost
  assert.equal(evaluateExitCost(5_000, snap(50_000, 2000), null), null); // no history
});

test("portfolio totals use only holdings with liquidity data", () => {
  const p = buildPortfolioFromPositions("W", [pos("A", 1_000, 10_000), pos("B", 500, 100_000), pos("C", 300, null)]);
  assert.equal(p.counted, 2);
  assert.equal(p.uncounted, 1);
  assert.equal(p.paperUsd, 1_500);
  assert.ok(p.realUsd < p.paperUsd && p.lostUsd > 0);
  assert.equal(p.positions[0].symbol, "A"); // largest first
});

test("card renders: SVG carries the numbers, PNG has a valid header", () => {
  const p = buildPortfolioFromPositions("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", [pos("A&B", 1_000, 10_000)]);
  const svg = renderCardSvg(p);
  assert.ok(svg.includes("A&amp;B"), "symbols must be XML-escaped");
  assert.ok(svg.includes("Data: CoinGecko"));
  const png = renderCardPng(p);
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("Exit link puts the token mint in the Jupiter URL", () => {
  assert.ok(jupiterExitUrl("MINT123").includes("MINT123"));
});

import { renderTokenCardPng, renderTokenCardSvg } from "../src/card";
import { buildVerdictFromFacts } from "../src/scout";

test("token card renders for any token: risk, flags and the exit ladder", () => {
  const v = buildVerdictFromFacts({
    mint: "7hCjQdPdMjqK8oNsJ9WkwVcVddx2LdXCd1JzH4DWpump", symbol: "ROBLOXPAD", name: "Roblox Pad",
    liquidityUsd: 25_700, volume24hUsd: 584_100, fdvUsd: 1_400_000, top4Pct: 34,
    mintAuthority: null, freezeAuthority: null, authorityKnown: true, oldestPoolAgeDays: 2,
  });
  const svg = renderTokenCardSvg(v);
  assert.ok(svg.includes("ROBLOXPAD") && svg.includes("IF YOU SOLD") && svg.includes("$100K"));
  assert.deepEqual([...renderTokenCardPng(v).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("token card still renders when CoinGecko has no liquidity data", () => {
  const v = buildVerdictFromFacts({
    mint: "M", symbol: "", name: "", liquidityUsd: null, volume24hUsd: null, fdvUsd: null, top4Pct: null,
    mintAuthority: null, freezeAuthority: null, authorityKnown: false, oldestPoolAgeDays: null,
  });
  assert.ok(renderTokenCardSvg(v).includes("No liquidity data"));
  assert.ok(renderTokenCardPng(v).length > 1000);
});
