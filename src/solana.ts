import { config } from "./config";
import type { Holding } from "./types";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpumeJb";
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const isValidAddress = (s: string): boolean => BASE58.test(s);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpc<T>(method: string, params: unknown[], attempt = 0): Promise<T> {
  const res = await fetch(config.solanaRpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (res.status === 429 && attempt < 3) {
    await sleep(800 * (attempt + 1));
    return rpc<T>(method, params, attempt + 1);
  }
  if (!res.ok) throw new Error(`RPC ${method} failed: HTTP ${res.status}`);
  const json: any = await res.json();
  if (json.error) throw new Error(`RPC ${method} error: ${json.error.message ?? JSON.stringify(json.error)}`);
  return json.result as T;
}

/** All non-zero SPL token balances for a wallet (classic Token program + Token-2022). */
export async function getHoldings(wallet: string): Promise<Holding[]> {
  const byMint = new Map<string, Holding>();
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const result = await rpc<{ value: any[] }>("getTokenAccountsByOwner", [wallet, { programId }, { encoding: "jsonParsed" }]);
    for (const acc of result.value) {
      const info = acc.account?.data?.parsed?.info;
      const mint: string | undefined = info?.mint;
      const ui = Number(info?.tokenAmount?.uiAmountString ?? info?.tokenAmount?.uiAmount ?? 0);
      if (!mint || !(ui > 0)) continue;
      const prev = byMint.get(mint);
      byMint.set(mint, { mint, amount: (prev?.amount ?? 0) + ui, decimals: Number(info.tokenAmount.decimals ?? 0) });
    }
  }
  return [...byMint.values()];
}

export interface MintInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number;
  supplyUi: number;
}

export async function getMintInfo(mint: string): Promise<MintInfo> {
  const result = await rpc<{ value: any }>("getAccountInfo", [mint, { encoding: "jsonParsed" }]);
  const parsed = result.value?.data?.parsed;
  if (!parsed || parsed.type !== "mint") throw new Error(`${mint} is not a token mint`);
  const info = parsed.info;
  const decimals = Number(info.decimals ?? 0);
  return {
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    decimals,
    supplyUi: Number(info.supply ?? 0) / 10 ** decimals,
  };
}

/**
 * Share of supply held by the 4 largest token accounts.
 * Caveat: the biggest account is often the liquidity pool's own vault. We therefore alert on the
 * CHANGE in this number (a rise of N points), not on its absolute level, so a static vault share cancels out.
 */
export async function getTop4Pct(mint: string, supplyUi: number): Promise<number | null> {
  if (!(supplyUi > 0)) return null;
  const result = await rpc<{ value: { uiAmount: number | null }[] }>("getTokenLargestAccounts", [mint]);
  const top = result.value.slice(0, 4).reduce((sum, a) => sum + (a.uiAmount ?? 0), 0);
  return Math.min(100, (top / supplyUi) * 100);
}

/** Decide whether a pasted address is a token mint or a wallet. Unfunded wallets don't exist on-chain yet, so null means wallet. */
export async function classifyAddress(address: string): Promise<"token" | "wallet" | "invalid"> {
  if (!isValidAddress(address)) return "invalid";
  const result = await rpc<{ value: any }>("getAccountInfo", [address, { encoding: "jsonParsed" }]);
  return result.value?.data?.parsed?.type === "mint" ? "token" : "wallet";
}
