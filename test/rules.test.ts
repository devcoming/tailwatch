import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb, Store } from "../src/db";
import { numbersAreGrounded } from "../src/explain";
import { evaluateRules, type RuleInput } from "../src/rules";
import { buildVerdictFromFacts } from "../src/scout";
import type { Snapshot } from "../src/types";

const base = (o: Partial<Snapshot> = {}): Snapshot => ({
  mint: "M", ts: 1000, symbol: "T", name: "Token", priceUsd: 1, liquidityUsd: 100_000, volume24hUsd: 50_000,
  fdvUsd: 1_000_000, top4Pct: 30, mintAuthority: null, freezeAuthority: null, authorityKnown: true, ...o,
});
const input = (o: Partial<RuleInput>): RuleInput => ({
  current: base(), liq3h: null, vol24h: null, conc24h: null, prevAuthority: null, ...o,
});

test("liquidity drop fires on % and $ thresholds, critical at 60%+", () => {
  const warn = evaluateRules(input({ current: base({ liquidityUsd: 55_000 }), liq3h: base({ liquidityUsd: 100_000 }) }));
  assert.equal(warn[0].rule, "LIQUIDITY_DROP");
  assert.equal(warn[0].severity, "warning");
  const crit = evaluateRules(input({ current: base({ liquidityUsd: 30_000 }), liq3h: base({ liquidityUsd: 100_000 }) }));
  assert.equal(crit[0].severity, "critical");
});

test("a 90% drop of a tiny pool is noise (absolute floor)", () => {
  const hits = evaluateRules(input({ current: base({ liquidityUsd: 20 }), liq3h: base({ liquidityUsd: 200 }) }));
  assert.equal(hits.length, 0);
});

test("volume collapse needs a meaningful prior volume", () => {
  assert.equal(evaluateRules(input({ current: base({ volume24hUsd: 100 }), vol24h: base({ volume24hUsd: 500 }) })).length, 0);
  const hits = evaluateRules(input({ current: base({ volume24hUsd: 5_000 }), vol24h: base({ volume24hUsd: 50_000 }) }));
  assert.equal(hits[0].rule, "VOLUME_COLLAPSE");
});

test("concentration rise of 15+ points fires", () => {
  const hits = evaluateRules(input({ current: base({ top4Pct: 50 }), conc24h: base({ top4Pct: 30 }) }));
  assert.equal(hits[0].rule, "CONCENTRATION_UP");
});

test("authority gained is critical; unchanged is silent", () => {
  const hits = evaluateRules(input({ current: base({ mintAuthority: "X" }), prevAuthority: base() }));
  assert.equal(hits[0].rule, "AUTHORITY_CHANGE");
  assert.equal(hits[0].severity, "critical");
  assert.equal(evaluateRules(input({ prevAuthority: base() })).length, 0);
});

test("baseline refuses stale history instead of mislabelling the window", () => {
  const store = new Store(openDb(":memory:"));
  store.insertSnapshot(base({ ts: 1_000 })); // very old
  assert.equal(store.baseline("M", 1_000 + 3 * 3600, 3 * 3600)?.ts, 1_000); // exactly 3h ago: ok
  assert.equal(store.baseline("M", 1_000 + 20 * 3600, 3 * 3600), null); // 20h gap: not "3h ago"
});

test("LLM output with invented numbers is rejected", () => {
  const facts = "Liquidity dropped 62% in 3h: $120.0K → $45.6K";
  assert.equal(numbersAreGrounded("Liquidity fell 62% in 3h.", facts), true);
  assert.equal(numbersAreGrounded("Liquidity fell 80% in 3h.", facts), false);
});

test("Scout flags active mint authority and grades risk", () => {
  const v = buildVerdictFromFacts({
    mint: "M", symbol: "T", name: "Token", liquidityUsd: 10_000, volume24hUsd: 100, fdvUsd: 5_000_000, top4Pct: 70,
    mintAuthority: "A", freezeAuthority: "B", authorityKnown: true, oldestPoolAgeDays: 1,
  });
  assert.ok(v.redFlags.some((f) => f.code === "MINT_AUTHORITY_ACTIVE"));
  assert.ok(["high", "critical"].includes(v.riskLevel));
});
