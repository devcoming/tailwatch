import type { AlertPayload, Verdict } from "./types";
import type { Portfolio } from "./portfolio";

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(2)}`;
}

export const pct = (n: number | null | undefined, digits = 0): string =>
  n === null || n === undefined || !Number.isFinite(n) ? "n/a" : `${n.toFixed(digits)}%`;

/** One decimal under 10%, none above. Keeps small exit costs readable. */
export const pctAuto = (n: number | null | undefined): string =>
  n === null || n === undefined || !Number.isFinite(n) ? "n/a" : `${n < 10 ? n.toFixed(1) : n.toFixed(0)}%`;

export function duration(sec: number): string {
  if (sec % 86400 === 0) return `${sec / 86400}d`;
  if (sec % 3600 === 0) return `${sec / 3600}h`;
  return `${Math.round(sec / 60)}m`;
}

export const shortAddr = (a: string): string => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

const RISK_ICON: Record<Verdict["riskLevel"], string> = {
  low: "🟢",
  medium: "🟡",
  high: "🟠",
  critical: "🔴",
  unknown: "⚪",
};

export function renderAlert(a: AlertPayload): string {
  const icon = a.severity === "critical" ? "🚨" : "⚠️";
  const lines: string[] = [];
  lines.push(`${icon} <b>${a.severity.toUpperCase()}</b> · <b>${escapeHtml(a.token.symbol || shortAddr(a.token.mint))}</b>`);
  lines.push(escapeHtml(a.headline));
  if (a.position) {
    const share = a.position.shareOfLiquidity;
    lines.push(
      `Your position: ${usd(a.position.valueUsd)}` +
        (share !== null ? ` (≈ ${pct(share, share < 1 ? 1 : 0)} of this token's pool liquidity)` : ""),
    );
  }
  if (a.exit) {
    lines.push(`If you sold it all now: ≈ ${usd(a.exit.proceedsUsd)} (−${pctAuto(a.exit.costPct)} slippage and fees, estimated)`);
  }
  lines.push("");
  lines.push(escapeHtml(a.explanation));
  lines.push("");
  lines.push(`<b>Suggested:</b> ${escapeHtml(a.suggestedAction)}`);
  lines.push("");
  lines.push("<i>Data: CoinGecko · Not financial advice</i>");
  return lines.join("\n");
}

export function renderVerdict(v: Verdict): string {
  const lines: string[] = [];
  lines.push(`${RISK_ICON[v.riskLevel]} <b>${escapeHtml(v.symbol || shortAddr(v.mint))}</b> · risk: <b>${v.riskLevel}</b>`);
  lines.push(`<i>${escapeHtml(v.name)}</i>`);
  lines.push("");
  lines.push(escapeHtml(v.summary));
  if (v.redFlags.length) {
    lines.push("");
    lines.push("<b>Red flags</b>");
    for (const f of v.redFlags) lines.push(`• ${escapeHtml(f.flag)}\n   <i>${escapeHtml(f.evidence)}</i>`);
  }
  if (v.positives.length) {
    lines.push("");
    lines.push("<b>Looks OK</b>");
    for (const p of v.positives) lines.push(`• ${escapeHtml(p)}`);
  }
  lines.push("");
  lines.push(`<code>${v.mint}</code>`);
  lines.push("<i>Data: CoinGecko + Solana RPC · Not financial advice</i>");
  return lines.join("\n");
}

export function renderPortfolio(p: Portfolio): string {
  const lines: string[] = [];
  lines.push(`<b>Paper value</b> ${usd(p.paperUsd)}  →  <b>realistic exit</b> ${usd(p.realUsd)}`);
  lines.push(
    p.lostUsd > 0
      ? `That's −${pctAuto(p.lostPct)} (−${usd(p.lostUsd)}) lost to slippage and fees if you sold everything now.`
      : "Nothing meaningful would be lost to slippage right now.",
  );
  lines.push("");
  for (const pos of p.positions.slice(0, 8)) {
    const name = escapeHtml(pos.symbol || shortAddr(pos.mint));
    lines.push(
      pos.exit
        ? `• <b>${name}</b>: ${usd(pos.valueUsd)} → ${usd(pos.exit.proceedsUsd)} (−${pctAuto(pos.exit.costPct)})`
        : `• <b>${name}</b>: ${usd(pos.valueUsd)} · no liquidity data`,
    );
  }
  if (p.positions.length > 8) lines.push(`…and ${p.positions.length - 8} more`);
  if (p.uncounted) lines.push(`\n<i>${p.uncounted} holding(s) without liquidity data are not counted.</i>`);
  lines.push("");
  lines.push("<i>Estimated from CoinGecko pool liquidity · Not financial advice</i>");
  return lines.join("\n");
}
