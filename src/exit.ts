import { config, USDC_MINT } from "./config";
import { metricsOf, type RuleHit } from "./rules";
import type { ExitEstimate, Snapshot } from "./types";

/**
 * Estimated cost of selling a whole position right now.
 *
 * Model: treat the token's pooled reserves as one constant-product pool. If the position is a fraction
 * s = value / liquidity of the token-side reserves, selling it all moves the price by s / (1 + s),
 * so proceeds = value / (1 + s), minus the swap fee.
 *
 * It is an ESTIMATE: concentrated-liquidity pools, routing and MEV all change real results.
 * Every place that shows it says "estimated".
 */
export function estimateExit(
  valueUsd: number,
  liquidityUsd: number | null,
  feeBps: number = config.exit.feeBps,
): ExitEstimate | null {
  if (!(valueUsd > 0) || liquidityUsd === null || !(liquidityUsd > 0)) return null;
  const share = valueUsd / liquidityUsd;
  const proceedsUsd = (valueUsd / (1 + share)) * (1 - feeBps / 10_000);
  return { valueUsd, liquidityUsd, proceedsUsd, costPct: (1 - proceedsUsd / valueUsd) * 100 };
}

/**
 * EXIT_COST_UP: the same position got meaningfully more expensive to sell than it was ~3h ago.
 * Needs a rise in points, a minimum current cost, and a minimum dollar impact, so it can't fire on noise.
 */
export function evaluateExitCost(
  valueUsd: number,
  current: Snapshot,
  before: Snapshot | null,
  th: typeof config.exit = config.exit,
): RuleHit | null {
  if (!before) return null;
  const now = estimateExit(valueUsd, current.liquidityUsd, th.feeBps);
  const then = estimateExit(valueUsd, before.liquidityUsd, th.feeBps);
  if (!now || !then) return null;
  const rise = now.costPct - then.costPct;
  if (rise < th.risePoints || now.costPct < th.minCostPct || (rise / 100) * valueUsd < th.minLossUsd) return null;
  return {
    rule: "EXIT_COST_UP",
    severity: now.costPct >= 30 ? "critical" : "warning",
    windowSec: config.rules.liquidityWindowSec,
    before: metricsOf(before),
    after: metricsOf(current),
    changePct: rise,
    extra: { costBeforePct: then.costPct, costAfterPct: now.costPct },
  };
}

/** Opens Jupiter's swap page with the token and USDC preselected. The user signs; we never touch funds. */
export function jupiterExitUrl(mint: string): string {
  return config.jupiterSwapUrl.replace("{input}", mint).replace("{output}", USDC_MINT);
}
