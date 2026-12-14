import { getTokenWithPools, type PoolInfo, type TokenMarket } from "./coingecko";
import { numbersAreGrounded } from "./explain";
import { pct, usd } from "./format";
import type { LLM } from "./llm";
import { getMintInfo, getTop4Pct } from "./solana";
import type { RedFlag, Verdict } from "./types";

export interface TokenFacts {
  mint: string;
  symbol: string;
  name: string;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  fdvUsd: number | null;
  top4Pct: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  authorityKnown: boolean;
  oldestPoolAgeDays: number | null;
}

/** Gather live facts. Each source fails independently so a partial verdict is still useful. */
export async function gatherFacts(mint: string, now = Math.floor(Date.now() / 1000)): Promise<TokenFacts> {
  let market: TokenMarket | null = null;
  let pools: PoolInfo[] = [];
  try {
    ({ market, pools } = await getTokenWithPools(mint));
  } catch (e) {
    console.warn("[scout] CoinGecko failed:", (e as Error).message);
  }
  let authority = { mintAuthority: null as string | null, freezeAuthority: null as string | null, known: false, top4: null as number | null };
  try {
    const info = await getMintInfo(mint);
    const top4 = await getTop4Pct(mint, info.supplyUi).catch(() => null);
    authority = { mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, known: true, top4 };
  } catch (e) {
    console.warn("[scout] RPC failed:", (e as Error).message);
  }
  const created = pools.map((p) => p.createdAt).filter((x): x is number => x !== null);
  return {
    mint,
    symbol: market?.symbol ?? "",
    name: market?.name ?? "",
    liquidityUsd: market?.liquidityUsd ?? null,
    volume24hUsd: market?.volume24hUsd ?? null,
    fdvUsd: market?.fdvUsd ?? null,
    top4Pct: authority.top4,
    mintAuthority: authority.mintAuthority,
    freezeAuthority: authority.freezeAuthority,
    authorityKnown: authority.known,
    oldestPoolAgeDays: created.length ? (now - Math.min(...created)) / 86400 : null,
  };
}

/** Deterministic red flags. Every flag carries the evidence that triggered it. */
export function redFlagsFor(f: TokenFacts): { flags: RedFlag[]; positives: string[] } {
  const flags: RedFlag[] = [];
  const positives: string[] = [];

  if (f.authorityKnown) {
    if (f.mintAuthority) flags.push({ code: "MINT_AUTHORITY_ACTIVE", weight: 3, flag: "The creator can still mint new tokens", evidence: `Mint authority is set to ${f.mintAuthority}` });
    else positives.push("Mint authority is renounced, so supply can't be inflated");
    if (f.freezeAuthority) flags.push({ code: "FREEZE_AUTHORITY_ACTIVE", weight: 3, flag: "Holders' tokens can be frozen", evidence: `Freeze authority is set to ${f.freezeAuthority}` });
    else positives.push("No freeze authority, so holders can't be frozen");
  }
  if (f.liquidityUsd === null) {
    flags.push({ code: "NO_MARKET_DATA", weight: 3, flag: "No liquidity data found for this token", evidence: "CoinGecko returned no pool reserves, so it may be untradable or brand new" });
  } else if (f.liquidityUsd < 50_000) {
    flags.push({ code: "THIN_LIQUIDITY", weight: 2, flag: "Very little money in the pools", evidence: `Total pool liquidity is ${usd(f.liquidityUsd)}` });
  } else positives.push(`Pool liquidity is ${usd(f.liquidityUsd)}`);

  if (f.top4Pct !== null) {
    if (f.top4Pct >= 50) flags.push({ code: "HIGH_CONCENTRATION", weight: 2, flag: "A few accounts hold most of the supply", evidence: `Top-4 token accounts hold ${pct(f.top4Pct)} (may include the pool's own vault)` });
    else positives.push(`Top-4 accounts hold ${pct(f.top4Pct)} of supply`);
  }
  if (f.oldestPoolAgeDays !== null && f.oldestPoolAgeDays < 7) {
    flags.push({ code: "NEW_POOL", weight: 1, flag: "The token's pools are very new", evidence: `Oldest tracked pool is ${f.oldestPoolAgeDays.toFixed(1)} days old` });
  }
  if (f.liquidityUsd !== null && f.liquidityUsd > 0 && f.volume24hUsd !== null && f.volume24hUsd / f.liquidityUsd < 0.02) {
    flags.push({ code: "LOW_ACTIVITY", weight: 1, flag: "Almost nobody is trading it", evidence: `24h volume ${usd(f.volume24hUsd)} against ${usd(f.liquidityUsd)} of liquidity` });
  }
  if (f.liquidityUsd && f.fdvUsd && f.liquidityUsd / f.fdvUsd < 0.01) {
    flags.push({ code: "LIQUIDITY_VS_FDV", weight: 1, flag: "Valuation is huge compared with real liquidity", evidence: `FDV ${usd(f.fdvUsd)} vs liquidity ${usd(f.liquidityUsd)}` });
  }
  return { flags, positives };
}

export function riskLevelFor(flags: RedFlag[], f: TokenFacts): Verdict["riskLevel"] {
  if (f.liquidityUsd === null && !f.authorityKnown) return "unknown";
  const score = flags.reduce((s, x) => s + x.weight, 0);
  return score >= 7 ? "critical" : score >= 4 ? "high" : score >= 2 ? "medium" : "low";
}

function templateSummary(f: TokenFacts, flags: RedFlag[], level: Verdict["riskLevel"]): string {
  const name = f.symbol || "This token";
  if (level === "unknown") return `${name}: not enough data was available to judge this token. Treat it as high risk until you can verify it.`;
  if (!flags.length) return `${name} shows no major red flags on the checks we run: permissions, liquidity, holder spread and activity. That's not a guarantee of safety.`;
  const top = flags.slice(0, 2).map((x) => x.flag.toLowerCase()).join(" and ");
  return `${name} looks ${level} risk. The main concerns: ${top}. The evidence for each is listed below.`;
}

const SYSTEM = `You write the summary for Scout, a token risk explainer on Solana.
Red flags and the risk level were already computed by fixed rules; do NOT change or add any. Write 2-3 plain-English
sentences summarising them for a non-expert. Use ONLY the facts given. Do not introduce numbers that are not in the facts.
No price predictions, no buy or sell instructions, no emojis.`;

export function buildVerdictFromFacts(f: TokenFacts, summary?: string): Verdict {
  const { flags, positives } = redFlagsFor(f);
  const level = riskLevelFor(flags, f);
  return {
    version: 1,
    mint: f.mint,
    symbol: f.symbol,
    name: f.name,
    riskLevel: level,
    summary: summary ?? templateSummary(f, flags, level),
    redFlags: flags.sort((a, b) => b.weight - a.weight),
    positives,
    facts: {
      liquidityUsd: f.liquidityUsd,
      volume24hUsd: f.volume24hUsd,
      fdvUsd: f.fdvUsd,
      top4Pct: f.top4Pct,
      mintAuthority: f.mintAuthority,
      freezeAuthority: f.freezeAuthority,
      oldestPoolAgeDays: f.oldestPoolAgeDays === null ? null : Number(f.oldestPoolAgeDays.toFixed(1)),
    },
    source: "CoinGecko + Solana RPC",
    generatedAt: Math.floor(Date.now() / 1000),
  };
}

export async function buildVerdict(llm: LLM, mint: string): Promise<Verdict> {
  const facts = await gatherFacts(mint);
  const draft = buildVerdictFromFacts(facts);
  const factText =
    `Token: ${facts.symbol || facts.mint}\nRisk level: ${draft.riskLevel}\n` +
    `Red flags: ${draft.redFlags.map((x) => `${x.flag} (${x.evidence})`).join("; ") || "none"}\n` +
    `Positives: ${draft.positives.join("; ") || "none"}`;
  const text = await llm.complete(SYSTEM, factText, 220);
  if (text && numbersAreGrounded(text, factText)) draft.summary = text;
  return draft;
}
