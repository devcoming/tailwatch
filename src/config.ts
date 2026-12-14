import "dotenv/config";

const num = (key: string, fallback: number): number => {
  const raw = process.env[key];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
};
const str = (key: string, fallback = ""): string => process.env[key] || fallback;

export const config = {
  telegramToken: str("TELEGRAM_BOT_TOKEN"),
  solanaRpc: str("SOLANA_RPC_URL", "https://api.mainnet-beta.solana.com"),

  coingecko: {
    apiKey: str("COINGECKO_API_KEY"),
    baseUrl: str("COINGECKO_BASE_URL", "https://pro-api.coingecko.com/api/v3"),
    keyHeader: str("COINGECKO_KEY_HEADER", "x-cg-pro-api-key"),
    batchSize: num("CG_BATCH_SIZE", 30),
    minIntervalMs: num("CG_MIN_INTERVAL_MS", 250), // simple client-side rate budget
  },

  llm: {
    anthropicKey: str("ANTHROPIC_API_KEY"),
    model: str("LLM_MODEL", "claude-sonnet-5-5"),
    timeoutMs: num("LLM_TIMEOUT_MS", 20000),
  },

  dbPath: str("DB_PATH", "./data/tailwatch.db"),
  pollIntervalSec: num("POLL_INTERVAL_SEC", 300),
  alertCooldownSec: num("ALERT_COOLDOWN_SEC", 6 * 3600),
  chainRefreshSec: num("CHAIN_REFRESH_SEC", 1800), // authority + holder checks hit RPC, so run them less often
  snapshotRetentionSec: 7 * 24 * 3600,

  // What counts as "long tail".
  longTail: {
    maxFdvUsd: num("LONG_TAIL_MAX_FDV_USD", 250_000_000),
    minPositionUsd: num("MIN_POSITION_USD", 5),
  },

  // Exit-cost model: how much of your paper value survives a market sell.
  exit: {
    feeBps: num("EXIT_FEE_BPS", 30), // assumed swap fee
    risePoints: num("EXIT_RISE_POINTS", 5), // alert when exit cost rises this many points in the liquidity window
    minCostPct: num("EXIT_MIN_COST_PCT", 10), // ...and is at least this expensive now
    minLossUsd: num("EXIT_MIN_LOSS_USD", 25), // ...and the extra cost is at least this many dollars
  },

  // Where the "Exit" button sends you. {input}/{output} are token mints. Swap UI link format is configurable.
  jupiterSwapUrl: str("JUPITER_SWAP_URL", "https://jup.ag/swap/{input}-{output}"),

  // Fixed rules decide when to alert. The LLM never does.
  rules: {
    liquidityWindowSec: 3 * 3600,
    liquidityDropPct: num("RULE_LIQ_DROP_PCT", 40),
    liquidityCriticalPct: num("RULE_LIQ_CRITICAL_PCT", 60),
    liquidityDropMinUsd: num("RULE_LIQ_DROP_MIN_USD", 5_000), // absolute floor: a 90% drop of $200 is noise

    volumeWindowSec: 24 * 3600,
    volumeDropPct: num("RULE_VOL_DROP_PCT", 70),
    volumeMinPriorUsd: num("RULE_VOL_MIN_PRIOR_USD", 10_000),

    concentrationWindowSec: 24 * 3600,
    concentrationUpPoints: num("RULE_CONC_UP_POINTS", 15),
  },
};

export type Thresholds = typeof config.rules;

export function assertConfig(): string[] {
  const problems: string[] = [];
  if (!config.telegramToken) problems.push("TELEGRAM_BOT_TOKEN is missing");
  if (!config.coingecko.apiKey) problems.push("COINGECKO_API_KEY is missing");
  return problems;
}

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// Stablecoins and majors are never "long tail", whatever the filters say.
export const EXCLUDED_MINTS = new Set<string>([
  "So11111111111111111111111111111111111111112", // wSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // JitoSOL
  "bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1", // bSOL
]);
