import { estimateExit } from "./exit";
import type { ExitEstimate } from "./types";
import type { ScanRow } from "./watcher";

export interface PositionView {
  mint: string;
  symbol: string;
  valueUsd: number;
  liquidityUsd: number | null;
  exit: ExitEstimate | null; // null when CoinGecko has no liquidity figure for the token
}

export interface Portfolio {
  wallet: string;
  paperUsd: number; // what the wallet "looks like" at spot prices
  realUsd: number; // what a market sell of everything would realistically return
  lostUsd: number;
  lostPct: number;
  counted: number;
  uncounted: number; // positions skipped in the totals because liquidity is unknown
  positions: PositionView[]; // largest first
}

export function buildPortfolioFromPositions(wallet: string, positions: PositionView[]): Portfolio {
  const sorted = [...positions].sort((a, b) => b.valueUsd - a.valueUsd);
  const counted = sorted.filter((p) => p.exit);
  const paperUsd = counted.reduce((s, p) => s + p.valueUsd, 0);
  const realUsd = counted.reduce((s, p) => s + (p.exit?.proceedsUsd ?? 0), 0);
  return {
    wallet,
    paperUsd,
    realUsd,
    lostUsd: paperUsd - realUsd,
    lostPct: paperUsd > 0 ? (1 - realUsd / paperUsd) * 100 : 0,
    counted: counted.length,
    uncounted: sorted.length - counted.length,
    positions: sorted,
  };
}

export function buildPortfolio(wallet: string, rows: ScanRow[]): Portfolio {
  const positions: PositionView[] = rows
    .filter((r) => r.watch.address === wallet && r.amount !== null && r.valueUsd !== null && r.valueUsd > 0)
    .map((r) => ({
      mint: r.snapshot.mint,
      symbol: r.snapshot.symbol,
      valueUsd: r.valueUsd as number,
      liquidityUsd: r.snapshot.liquidityUsd,
      exit: estimateExit(r.valueUsd as number, r.snapshot.liquidityUsd),
    }));
  return buildPortfolioFromPositions(wallet, positions);
}
