import { config, type Thresholds } from "./config";
import type { Metrics, RuleId, Severity, Snapshot } from "./types";

export interface RuleInput {
  current: Snapshot;
  liq3h: Snapshot | null; // snapshot ~3h ago
  vol24h: Snapshot | null; // snapshot ~24h ago
  conc24h: Snapshot | null; // snapshot ~24h ago
  prevAuthority: Snapshot | null; // last snapshot where authorities were read
}

export interface RuleHit {
  rule: RuleId;
  severity: Severity;
  windowSec: number;
  before: Metrics;
  after: Metrics;
  changePct: number | null; // % drop for liquidity/volume, points for concentration
  extra?: { costBeforePct: number; costAfterPct: number }; // EXIT_COST_UP only
}

export const metricsOf = (s: Snapshot): Metrics => ({
  liquidityUsd: s.liquidityUsd,
  volume24hUsd: s.volume24hUsd,
  top4Pct: s.top4Pct,
  mintAuthority: s.mintAuthority,
  freezeAuthority: s.freezeAuthority,
});

/**
 * Deterministic materiality rules. Pure function: same input, same output.
 * The LLM is never consulted here. It only explains hits afterwards.
 */
export function evaluateRules(i: RuleInput, th: Thresholds = config.rules): RuleHit[] {
  const hits: RuleHit[] = [];
  const cur = i.current;

  // 1. Liquidity drop: needs BOTH a percentage and an absolute threshold, or it's noise.
  if (i.liq3h && i.liq3h.liquidityUsd && cur.liquidityUsd !== null) {
    const before = i.liq3h.liquidityUsd;
    const dropPct = ((before - cur.liquidityUsd) / before) * 100;
    const dropUsd = before - cur.liquidityUsd;
    if (dropPct >= th.liquidityDropPct && dropUsd >= th.liquidityDropMinUsd) {
      hits.push({
        rule: "LIQUIDITY_DROP",
        severity: dropPct >= th.liquidityCriticalPct ? "critical" : "warning",
        windowSec: th.liquidityWindowSec,
        before: metricsOf(i.liq3h),
        after: metricsOf(cur),
        changePct: dropPct,
      });
    }
  }

  // 2. Volume collapse: the prior-volume floor plays the role of the absolute threshold.
  if (i.vol24h && i.vol24h.volume24hUsd && cur.volume24hUsd !== null && i.vol24h.volume24hUsd >= th.volumeMinPriorUsd) {
    const before = i.vol24h.volume24hUsd;
    const dropPct = ((before - cur.volume24hUsd) / before) * 100;
    if (dropPct >= th.volumeDropPct) {
      hits.push({
        rule: "VOLUME_COLLAPSE",
        severity: "warning",
        windowSec: th.volumeWindowSec,
        before: metricsOf(i.vol24h),
        after: metricsOf(cur),
        changePct: dropPct,
      });
    }
  }

  // 3. Holder concentration up (in percentage points).
  if (i.conc24h && i.conc24h.top4Pct !== null && cur.top4Pct !== null) {
    const rise = cur.top4Pct - i.conc24h.top4Pct;
    if (rise >= th.concentrationUpPoints) {
      hits.push({
        rule: "CONCENTRATION_UP",
        severity: "warning",
        windowSec: th.concentrationWindowSec,
        before: metricsOf(i.conc24h),
        after: metricsOf(cur),
        changePct: rise,
      });
    }
  }

  // 4. Mint or freeze authority changed.
  const prev = i.prevAuthority;
  if (prev && prev.authorityKnown && cur.authorityKnown) {
    const mintChanged = prev.mintAuthority !== cur.mintAuthority;
    const freezeChanged = prev.freezeAuthority !== cur.freezeAuthority;
    if (mintChanged || freezeChanged) {
      const nowPowerful =
        (prev.mintAuthority === null && cur.mintAuthority !== null) ||
        (prev.freezeAuthority === null && cur.freezeAuthority !== null);
      hits.push({
        rule: "AUTHORITY_CHANGE",
        severity: nowPowerful ? "critical" : "warning",
        windowSec: Math.max(cur.ts - prev.ts, 0),
        before: metricsOf(prev),
        after: metricsOf(cur),
        changePct: null,
      });
    }
  }

  return hits;
}
