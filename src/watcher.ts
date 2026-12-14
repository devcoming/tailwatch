import { randomUUID } from "node:crypto";
import { getTokensBatch, type TokenMarket } from "./coingecko";
import { config, EXCLUDED_MINTS } from "./config";
import { nowSec, type Store } from "./db";
import { buildHeadline, suggestedAction, writeExplanation } from "./explain";
import { estimateExit, evaluateExitCost } from "./exit";
import type { LLM } from "./llm";
import { evaluateRules, type RuleHit } from "./rules";
import { getHoldings, getMintInfo, getTop4Pct } from "./solana";
import type { AlertPayload, ExitEstimate, Snapshot, Watch } from "./types";

export type Notify = (chatId: number, alert: AlertPayload) => Promise<void>;

interface Target {
  watch: Watch;
  mint: string;
  amount: number | null; // null when watching a bare token
}

export interface ScanRow {
  watch: Watch;
  snapshot: Snapshot;
  amount: number | null;
  valueUsd: number | null;
}

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[watcher]", ...a);

export class Watcher {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastChainRefresh = new Map<string, number>();

  constructor(
    private store: Store,
    private notify: Notify,
    private llm: LLM,
    private clock: () => number = nowSec,
  ) {}

  start(): void {
    const loop = async () => {
      if (!this.busy) {
        this.busy = true;
        try {
          await this.scan(this.store.allWatches());
        } catch (e) {
          log("tick failed:", (e as Error).message);
        } finally {
          this.busy = false;
        }
      }
      this.timer = setTimeout(loop, config.pollIntervalSec * 1000);
    };
    void loop();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  /**
   * One pass: read holdings, fetch market data once per distinct token, store snapshots,
   * run fixed rules, and send alerts. Shared across users, so two wallets holding the
   * same coin cost one CoinGecko lookup.
   */
  async scan(watches: Watch[], opts: { alert?: boolean } = {}): Promise<ScanRow[]> {
    if (!watches.length) return [];
    const now = this.clock();

    // 1. Targets
    const targets: Target[] = [];
    for (const w of watches) {
      if (w.kind === "token") {
        targets.push({ watch: w, mint: w.address, amount: null });
        continue;
      }
      try {
        for (const h of await getHoldings(w.address)) {
          if (!EXCLUDED_MINTS.has(h.mint)) targets.push({ watch: w, mint: h.mint, amount: h.amount });
        }
      } catch (e) {
        log(`holdings failed for ${w.address}:`, (e as Error).message);
      }
    }
    if (!targets.length) return [];

    // 2. Market data, one batched call set for every distinct mint
    let market = new Map<string, TokenMarket>();
    try {
      market = await getTokensBatch([...new Set(targets.map((t) => t.mint))]);
    } catch (e) {
      log("CoinGecko failed:", (e as Error).message);
      return [];
    }

    // 3. The long-tail filter: CoinGecko must know it, it must be small, and the position must matter.
    const kept = targets.filter((t) => {
      const m = market.get(t.mint);
      if (!m) return false;
      if (t.watch.kind === "token") return true;
      const cap = m.fdvUsd ?? m.marketCapUsd;
      if (cap !== null && cap > config.longTail.maxFdvUsd) return false;
      return (m.priceUsd ?? 0) * (t.amount ?? 0) >= config.longTail.minPositionUsd;
    });

    // 4. Snapshots, one per distinct mint
    const snaps = new Map<string, Snapshot>();
    for (const mint of new Set(kept.map((t) => t.mint))) {
      const m = market.get(mint)!;
      const prev = this.store.latestSnapshot(mint);
      let chain = {
        mintAuthority: prev?.mintAuthority ?? null,
        freezeAuthority: prev?.freezeAuthority ?? null,
        known: prev?.authorityKnown ?? false,
        top4: prev?.top4Pct ?? null,
      };
      if (now - (this.lastChainRefresh.get(mint) ?? 0) >= config.chainRefreshSec) {
        try {
          const info = await getMintInfo(mint);
          const top4 = await getTop4Pct(mint, info.supplyUi).catch(() => chain.top4);
          chain = { mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, known: true, top4 };
          this.lastChainRefresh.set(mint, now);
        } catch (e) {
          log(`on-chain refresh failed for ${mint}:`, (e as Error).message);
        }
      }
      const snap: Snapshot = {
        mint, ts: now, symbol: m.symbol, name: m.name,
        priceUsd: m.priceUsd, liquidityUsd: m.liquidityUsd, volume24hUsd: m.volume24hUsd, fdvUsd: m.fdvUsd,
        top4Pct: chain.top4, mintAuthority: chain.mintAuthority, freezeAuthority: chain.freezeAuthority,
        authorityKnown: chain.known,
      };
      this.store.insertSnapshot(snap);
      snaps.set(mint, snap);
    }

    // 5. Rules, once per mint
    const hits = new Map<string, RuleHit[]>();
    const liqBase = new Map<string, Snapshot | null>();
    const th = config.rules;
    for (const [mint, cur] of snaps) {
      const liq3h = this.store.baseline(mint, cur.ts, th.liquidityWindowSec);
      liqBase.set(mint, liq3h);
      hits.set(
        mint,
        evaluateRules({
          current: cur,
          liq3h,
          vol24h: this.store.baseline(mint, cur.ts, th.volumeWindowSec),
          conc24h: this.store.baseline(mint, cur.ts, th.concentrationWindowSec),
          prevAuthority: this.store.lastKnownAuthority(mint, cur.ts),
        }),
      );
    }

    // 6. Alerts, per watcher of each mint
    const rows: ScanRow[] = [];
    for (const t of kept) {
      const snap = snaps.get(t.mint)!;
      const valueUsd = t.amount !== null && snap.priceUsd !== null ? t.amount * snap.priceUsd : null;
      rows.push({ watch: t.watch, snapshot: snap, amount: t.amount, valueUsd });

      // Position-specific exit cost. Skipped when a liquidity drop already fired, since that's the same event.
      const exit = valueUsd !== null ? estimateExit(valueUsd, snap.liquidityUsd) : null;
      const mintHits = hits.get(t.mint) ?? [];
      const toSend = [...mintHits];
      if (valueUsd !== null && !mintHits.some((h) => h.rule === "LIQUIDITY_DROP")) {
        const exitHit = evaluateExitCost(valueUsd, snap, liqBase.get(t.mint) ?? null);
        if (exitHit) toSend.push(exitHit);
      }
      if (opts.alert !== false) for (const hit of toSend) await this.maybeAlert(t, snap, hit, now, exit);
    }

    this.store.pruneSnapshots(now - config.snapshotRetentionSec);
    return rows;
  }

  private async maybeAlert(t: Target, snap: Snapshot, hit: RuleHit, now: number, exit: ExitEstimate | null): Promise<void> {
    const { chatId, address, kind } = t.watch;
    if (this.store.isMuted(chatId, t.mint, now)) return;
    if (this.store.recentAlertExists(chatId, address, t.mint, hit.rule, now - config.alertCooldownSec)) return;

    const headline = buildHeadline(hit, snap.symbol);
    const valueUsd = t.amount !== null && snap.priceUsd !== null ? t.amount * snap.priceUsd : null;
    const alert: AlertPayload = {
      version: 1,
      id: randomUUID(),
      chatId,
      target: { kind, address },
      token: { mint: t.mint, symbol: snap.symbol, name: snap.name },
      rule: hit.rule,
      severity: hit.severity,
      windowSec: hit.windowSec,
      before: hit.before,
      after: hit.after,
      changePct: hit.changePct,
      position:
        t.amount !== null && valueUsd !== null
          ? {
              amount: t.amount,
              valueUsd,
              shareOfLiquidity: snap.liquidityUsd ? (valueUsd / snap.liquidityUsd) * 100 : null,
            }
          : null,
      exit,
      headline,
      explanation: await writeExplanation(this.llm, hit, snap.symbol, headline),
      suggestedAction: suggestedAction(hit),
      source: "CoinGecko",
      createdAt: now,
    };
    try {
      await this.notify(chatId, alert);
      this.store.saveAlert(alert); // saved only after delivery, so a failed send is retried next tick
      log(`alert ${hit.rule}/${hit.severity} → chat ${chatId} (${snap.symbol || t.mint})`);
    } catch (e) {
      log(`notify failed for chat ${chatId}:`, (e as Error).message);
    }
  }
}
