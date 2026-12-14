// ---------------------------------------------------------------------------
// FROZEN CONTRACTS. Change these only if everyone on the team agrees,
// because the watcher, the bot and the Scout verdict all build on them.
// ---------------------------------------------------------------------------

export type RuleId = "LIQUIDITY_DROP" | "VOLUME_COLLAPSE" | "CONCENTRATION_UP" | "AUTHORITY_CHANGE" | "EXIT_COST_UP";
export type Severity = "warning" | "critical";
export type WatchKind = "wallet" | "token";

export interface Watch {
  id: number;
  chatId: number;
  kind: WatchKind;
  address: string;
  createdAt: number;
}

export interface Holding {
  mint: string;
  amount: number; // UI amount (already divided by decimals)
  decimals: number;
}

/** One observation of a token at a point in time. Shared by every user watching that token. */
export interface Snapshot {
  mint: string;
  ts: number; // unix seconds
  symbol: string;
  name: string;
  priceUsd: number | null;
  liquidityUsd: number | null; // CoinGecko total_reserve_in_usd (this token's side across its pools)
  volume24hUsd: number | null;
  fdvUsd: number | null;
  top4Pct: number | null; // share of supply held by the 4 largest token accounts
  mintAuthority: string | null;
  freezeAuthority: string | null;
  authorityKnown: boolean; // false until the first successful on-chain read
}

export interface Metrics {
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  top4Pct: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
}

/** What it would cost to sell a whole position right now. An estimate, never a quote. */
export interface ExitEstimate {
  valueUsd: number; // position value at the current spot price ("paper value")
  liquidityUsd: number; // this token's pool reserves used for the estimate
  costPct: number; // price impact plus swap fee, as a % of paper value
  proceedsUsd: number; // what you'd realistically get
}

export interface AlertPayload {
  version: 1;
  id: string;
  chatId: number;
  target: { kind: WatchKind; address: string };
  token: { mint: string; symbol: string; name: string };
  rule: RuleId;
  severity: Severity;
  windowSec: number;
  before: Metrics;
  after: Metrics;
  changePct: number | null; // % for liquidity/volume, points for concentration
  position: { amount: number; valueUsd: number; shareOfLiquidity: number | null } | null;
  exit: ExitEstimate | null; // additive field: estimated cost of selling the whole position now
  headline: string; // deterministic, carries every number
  explanation: string; // LLM-written (or template fallback), never adds numbers
  suggestedAction: string;
  source: "CoinGecko";
  createdAt: number;
}

export interface RedFlag {
  code: string;
  flag: string;
  evidence: string;
  weight: number;
}

export interface Verdict {
  version: 1;
  mint: string;
  symbol: string;
  name: string;
  riskLevel: "low" | "medium" | "high" | "critical" | "unknown";
  summary: string;
  redFlags: RedFlag[];
  positives: string[];
  facts: Record<string, string | number | null>;
  source: "CoinGecko + Solana RPC";
  generatedAt: number;
}
