import type { LLM } from "./llm";
import type { RuleHit } from "./rules";
import type { RuleId } from "./types";
import { duration, pct, pctAuto, usd } from "./format";

/** Every number the user sees in an alert comes from here, not from the model. */
export function buildHeadline(hit: RuleHit, symbol: string): string {
  const w = duration(hit.windowSec);
  switch (hit.rule) {
    case "LIQUIDITY_DROP":
      return `Liquidity dropped ${pct(hit.changePct)} in ${w}: ${usd(hit.before.liquidityUsd)} → ${usd(hit.after.liquidityUsd)}`;
    case "VOLUME_COLLAPSE":
      return `24h trading volume fell ${pct(hit.changePct)} vs ${w} ago: ${usd(hit.before.volume24hUsd)} → ${usd(hit.after.volume24hUsd)}`;
    case "CONCENTRATION_UP":
      return `Top-4 holders now control ${pct(hit.after.top4Pct)} of supply, up ${hit.changePct?.toFixed(0)} points from ${pct(hit.before.top4Pct)} in ${w}`;
    case "EXIT_COST_UP":
      return hit.extra
        ? `Selling your whole position would now cost about ${pctAuto(hit.extra.costAfterPct)} in slippage and fees, up from ${pctAuto(hit.extra.costBeforePct)} ${w} ago`
        : "Selling your position has become more expensive";
    case "AUTHORITY_CHANGE": {
      const parts: string[] = [];
      if (hit.before.mintAuthority !== hit.after.mintAuthority)
        parts.push(hit.after.mintAuthority ? "a mint authority is now set" : "mint authority was renounced");
      if (hit.before.freezeAuthority !== hit.after.freezeAuthority)
        parts.push(hit.after.freezeAuthority ? "a freeze authority is now set" : "freeze authority was renounced");
      return `${symbol || "Token"} control changed: ${parts.join(" and ")}`;
    }
  }
}

const ACTIONS: Record<RuleId, { warning: string; critical: string }> = {
  LIQUIDITY_DROP: {
    warning: "Check whether you can still sell near the quoted price, and consider trimming if the drop continues.",
    critical: "Consider reducing or exiting your position now, while exits are still possible, and check the pool before trading.",
  },
  VOLUME_COLLAPSE: {
    warning: "Interest is fading, so check the token's recent activity and think about whether you still want this exposure.",
    critical: "Interest is fading, so check the token's recent activity and think about whether you still want this exposure.",
  },
  CONCENTRATION_UP: {
    warning: "A few wallets hold more than before. Consider reducing exposure if you can't explain why.",
    critical: "A few wallets hold more than before. Consider reducing exposure if you can't explain why.",
  },
  EXIT_COST_UP: {
    warning: "Exiting is getting more expensive. Consider trimming in smaller pieces rather than waiting.",
    critical: "Exiting is already expensive. Consider trimming in smaller pieces, and check the pool before you sell.",
  },
  AUTHORITY_CHANGE: {
    warning: "Look up what changed on-chain before adding more, and consider reducing exposure until it's explained.",
    critical: "Someone gained power to mint or freeze this token. Consider reducing exposure until it's explained.",
  },
};
export const suggestedAction = (hit: RuleHit): string => ACTIONS[hit.rule][hit.severity];

const TEMPLATES: Record<RuleId, string> = {
  LIQUIDITY_DROP:
    "Less money sits in this token's pools than a few hours ago, so each sale moves the price more and large exits get harder.",
  VOLUME_COLLAPSE: "Far fewer people are trading this token, which often means it's losing attention and exits get slower.",
  CONCENTRATION_UP: "A handful of wallets now hold a bigger slice of the supply, so a few sales could move the price sharply.",
  EXIT_COST_UP: "The pool is thinner compared with your position size, so selling it all would push the price down more than it would have a few hours ago.",
  AUTHORITY_CHANGE: "Whoever controls these on-chain permissions can create more tokens or freeze holders, which changes the risk of holding it.",
};

/** Stop the model from sneaking in numbers that weren't in the facts. */
export function numbersAreGrounded(output: string, facts: string): boolean {
  const norm = (s: string) => s.replace(/,/g, "");
  const f = norm(facts);
  const nums = norm(output).match(/\d+(?:\.\d+)?/g) ?? [];
  return nums.every((n) => f.includes(n));
}

const SYSTEM = `You write the explanation line for TailWatch, a Solana wallet watcher.
Fixed rules already decided to alert; you do NOT decide anything. Write 2 short plain-English sentences
explaining what the change means for someone holding a small token. Use ONLY the facts given. Do not
introduce any number that is not in the facts. No price predictions, no hype, no buy advice, no emojis.`;

export async function writeExplanation(llm: LLM, hit: RuleHit, symbol: string, headline: string): Promise<string> {
  const facts = `Token: ${symbol}\nRule: ${hit.rule}\nWindow: ${duration(hit.windowSec)}\nChange: ${headline}`;
  const text = await llm.complete(SYSTEM, facts, 160);
  if (text && numbersAreGrounded(text, facts)) return text;
  return TEMPLATES[hit.rule];
}
