import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config";
import type { AlertPayload, Snapshot, Watch, WatchKind } from "./types";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (chat_id, address)
);
CREATE TABLE IF NOT EXISTS snapshots (
  mint TEXT NOT NULL,
  ts INTEGER NOT NULL,
  symbol TEXT, name TEXT,
  price_usd REAL, liquidity_usd REAL, volume24h_usd REAL, fdv_usd REAL, top4_pct REAL,
  mint_authority TEXT, freeze_authority TEXT,
  authority_known INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (mint, ts)
);
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  chat_id INTEGER NOT NULL,
  target TEXT NOT NULL,
  mint TEXT NOT NULL,
  rule TEXT NOT NULL,
  severity TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_lookup ON alerts (chat_id, target, mint, rule, created_at);
CREATE TABLE IF NOT EXISTS mutes (
  chat_id INTEGER NOT NULL,
  mint TEXT NOT NULL,
  until INTEGER NOT NULL,
  PRIMARY KEY (chat_id, mint)
);
`;

export function openDb(path: string = config.dbPath): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  return db;
}

type Row = Record<string, any>;

const toSnapshot = (r: Row): Snapshot => ({
  mint: r.mint,
  ts: r.ts,
  symbol: r.symbol ?? "",
  name: r.name ?? "",
  priceUsd: r.price_usd,
  liquidityUsd: r.liquidity_usd,
  volume24hUsd: r.volume24h_usd,
  fdvUsd: r.fdv_usd,
  top4Pct: r.top4_pct,
  mintAuthority: r.mint_authority,
  freezeAuthority: r.freeze_authority,
  authorityKnown: !!r.authority_known,
});

const toWatch = (r: Row): Watch => ({
  id: r.id,
  chatId: r.chat_id,
  kind: r.kind as WatchKind,
  address: r.address,
  createdAt: r.created_at,
});

export class Store {
  constructor(private db: DatabaseSync) {}

  // ---- watches ----
  addWatch(chatId: number, kind: WatchKind, address: string, now = nowSec()): Watch {
    this.db
      .prepare("INSERT OR IGNORE INTO watches (chat_id, kind, address, created_at) VALUES (?,?,?,?)")
      .run(chatId, kind, address, now);
    return toWatch(this.db.prepare("SELECT * FROM watches WHERE chat_id=? AND address=?").get(chatId, address) as Row);
  }
  removeWatch(chatId: number, address: string): boolean {
    return this.db.prepare("DELETE FROM watches WHERE chat_id=? AND address=?").run(chatId, address).changes > 0;
  }
  listWatches(chatId: number): Watch[] {
    return (this.db.prepare("SELECT * FROM watches WHERE chat_id=? ORDER BY id").all(chatId) as Row[]).map(toWatch);
  }
  allWatches(): Watch[] {
    return (this.db.prepare("SELECT * FROM watches ORDER BY id").all() as Row[]).map(toWatch);
  }

  // ---- snapshots ----
  insertSnapshot(s: Snapshot): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO snapshots
         (mint, ts, symbol, name, price_usd, liquidity_usd, volume24h_usd, fdv_usd, top4_pct,
          mint_authority, freeze_authority, authority_known)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        s.mint, s.ts, s.symbol, s.name, s.priceUsd, s.liquidityUsd, s.volume24hUsd, s.fdvUsd,
        s.top4Pct, s.mintAuthority, s.freezeAuthority, s.authorityKnown ? 1 : 0,
      );
  }
  latestSnapshot(mint: string): Snapshot | null {
    const r = this.db.prepare("SELECT * FROM snapshots WHERE mint=? ORDER BY ts DESC LIMIT 1").get(mint) as Row | undefined;
    return r ? toSnapshot(r) : null;
  }
  /**
   * The snapshot closest to (now - windowSec), but only if it's recent enough to honestly
   * call it "windowSec ago". If the app was offline, we return null instead of lying about the window.
   */
  baseline(mint: string, now: number, windowSec: number): Snapshot | null {
    const target = now - windowSec;
    const tolerance = Math.max(windowSec * 0.5, 600);
    const r = this.db
      .prepare("SELECT * FROM snapshots WHERE mint=? AND ts<=? AND ts>=? ORDER BY ts DESC LIMIT 1")
      .get(mint, target, target - tolerance) as Row | undefined;
    return r ? toSnapshot(r) : null;
  }
  lastKnownAuthority(mint: string, beforeTs: number): Snapshot | null {
    const r = this.db
      .prepare("SELECT * FROM snapshots WHERE mint=? AND ts<? AND authority_known=1 ORDER BY ts DESC LIMIT 1")
      .get(mint, beforeTs) as Row | undefined;
    return r ? toSnapshot(r) : null;
  }
  pruneSnapshots(olderThan: number): void {
    this.db.prepare("DELETE FROM snapshots WHERE ts<?").run(olderThan);
  }

  // ---- alerts ----
  saveAlert(a: AlertPayload): void {
    this.db
      .prepare("INSERT OR REPLACE INTO alerts (id, chat_id, target, mint, rule, severity, created_at, payload) VALUES (?,?,?,?,?,?,?,?)")
      .run(a.id, a.chatId, a.target.address, a.token.mint, a.rule, a.severity, a.createdAt, JSON.stringify(a));
  }
  getAlert(id: string): AlertPayload | null {
    const r = this.db.prepare("SELECT payload FROM alerts WHERE id=?").get(id) as Row | undefined;
    return r ? (JSON.parse(r.payload) as AlertPayload) : null;
  }
  recentAlertExists(chatId: number, target: string, mint: string, rule: string, since: number): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM alerts WHERE chat_id=? AND target=? AND mint=? AND rule=? AND created_at>=? LIMIT 1")
      .get(chatId, target, mint, rule, since);
  }

  // ---- mutes ----
  mute(chatId: number, mint: string, until: number): void {
    this.db.prepare("INSERT OR REPLACE INTO mutes (chat_id, mint, until) VALUES (?,?,?)").run(chatId, mint, until);
  }
  isMuted(chatId: number, mint: string, now: number): boolean {
    return !!this.db.prepare("SELECT 1 FROM mutes WHERE chat_id=? AND mint=? AND until>?").get(chatId, mint, now);
  }
}

export const nowSec = (): number => Math.floor(Date.now() / 1000);
