import { config } from "./config";

export interface TokenMarket {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  liquidityUsd: number | null; // total_reserve_in_usd: this token's reserves across all its pools
  volume24hUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
}

export interface PoolInfo {
  name: string;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  createdAt: number | null; // unix seconds
}

const NETWORK = "solana";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Tiny serial rate limiter so we stay inside the plan's per-minute budget.
let lastCall = 0;
let chain: Promise<void> = Promise.resolve();
function throttle(): Promise<void> {
  const run = chain.then(async () => {
    const wait = lastCall + config.coingecko.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
  });
  chain = run.catch(() => {});
  return run;
}

async function cg<T>(path: string, query: Record<string, string> = {}, attempt = 0): Promise<T> {
  await throttle();
  const qs = new URLSearchParams(query).toString();
  const url = `${config.coingecko.baseUrl}${path}${qs ? `?${qs}` : ""}`;
  const res = await fetch(url, {
    headers: { accept: "application/json", [config.coingecko.keyHeader]: config.coingecko.apiKey },
  });
  if (res.status === 429 && attempt < 3) {
    const retryAfter = Number(res.headers.get("retry-after")) || 2 * (attempt + 1);
    await sleep(retryAfter * 1000);
    return cg<T>(path, query, attempt + 1);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`CoinGecko ${path} failed: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

const toMarket = (a: any, fallbackMint = ""): TokenMarket => ({
  mint: a.address ?? fallbackMint,
  symbol: a.symbol ?? "",
  name: a.name ?? "",
  priceUsd: toNum(a.price_usd),
  liquidityUsd: toNum(a.total_reserve_in_usd),
  volume24hUsd: toNum(a.volume_usd?.h24),
  fdvUsd: toNum(a.fdv_usd),
  marketCapUsd: toNum(a.market_cap_usd),
});

/** GET /onchain/networks/{network}/tokens/multi/{addresses}. Tokens CoinGecko doesn't know are simply absent from the map. */
export async function getTokensBatch(mints: string[]): Promise<Map<string, TokenMarket>> {
  const out = new Map<string, TokenMarket>();
  for (let i = 0; i < mints.length; i += config.coingecko.batchSize) {
    const chunk = mints.slice(i, i + config.coingecko.batchSize);
    const json = await cg<{ data?: { attributes: any }[] }>(`/onchain/networks/${NETWORK}/tokens/multi/${chunk.join(",")}`);
    for (const item of json.data ?? []) {
      const m = toMarket(item.attributes);
      if (m.mint) out.set(m.mint, m);
    }
  }
  return out;
}

/** GET /onchain/networks/{network}/tokens/{address}?include=top_pools, used by Scout for pool age and depth. */
export async function getTokenWithPools(mint: string): Promise<{ market: TokenMarket | null; pools: PoolInfo[] }> {
  const json = await cg<{ data?: { attributes: any }; included?: { type: string; attributes: any }[] }>(
    `/onchain/networks/${NETWORK}/tokens/${mint}`,
    { include: "top_pools" },
  );
  const market = json.data ? toMarket(json.data.attributes, mint) : null;
  const pools: PoolInfo[] = (json.included ?? [])
    .filter((x) => x.type === "pool")
    .map((x) => ({
      name: x.attributes?.name ?? "",
      liquidityUsd: toNum(x.attributes?.reserve_in_usd),
      volume24hUsd: toNum(x.attributes?.volume_usd?.h24),
      createdAt: x.attributes?.pool_created_at ? Math.floor(Date.parse(x.attributes.pool_created_at) / 1000) || null : null,
    }));
  return { market, pools };
}
