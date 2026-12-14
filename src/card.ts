import { Resvg } from "@resvg/resvg-js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFS_SVG, MARK_INNER } from "./brand";
import { pctAuto, shortAddr, usd } from "./format";
import type { Portfolio } from "./portfolio";

const FONT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "fonts");
const W = 1200;
const H = 630;
const MAX_ROWS = 4;

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const costColor = (pct: number): string => (pct < 5 ? "#14F195" : pct < 15 ? "#FFB020" : "#FF5C5C");

/** The shareable card: paper value vs. realistic exit value, with the biggest holdings underneath. */
export function renderCardSvg(p: Portfolio): string {
  const lostColor = costColor(p.lostPct);
  const pill =
    p.lostUsd > 0
      ? `−${pctAuto(p.lostPct)} (${usd(p.lostUsd)}) lost to slippage and fees if you sold everything today`
      : "Almost nothing lost to slippage and fees if you sold today";
  const pillW = Math.min(1080, pill.length * 10.2 + 44);

  const rows = p.positions.slice(0, MAX_ROWS).map((pos, i) => {
    const y = 414 + i * 46;
    const name = esc((pos.symbol || shortAddr(pos.mint)).slice(0, 12));
    if (!pos.exit) {
      return `<text x="60" y="${y}" font-size="26" font-weight="700" fill="#FFFFFF">${name}</text>
<text x="300" y="${y}" font-size="24" fill="#C9D2F0">${usd(pos.valueUsd)}</text>
<text x="520" y="${y}" font-size="22" fill="#6F7BA6">no liquidity data</text>`;
    }
    const c = costColor(pos.exit.costPct);
    const barW = Math.max(8, Math.min(1, pos.exit.costPct / 50) * 380);
    return `<text x="60" y="${y}" font-size="26" font-weight="700" fill="#FFFFFF">${name}</text>
<text x="300" y="${y}" font-size="24" fill="#C9D2F0">${usd(pos.valueUsd)}</text>
<rect x="520" y="${y - 16}" width="380" height="14" rx="7" fill="#1B2450"/>
<rect x="520" y="${y - 16}" width="${barW.toFixed(1)}" height="14" rx="7" fill="${c}"/>
<text x="920" y="${y}" font-size="24" font-weight="700" fill="${c}">−${pctAuto(pos.exit.costPct)}</text>
<text x="1140" y="${y}" font-size="24" font-weight="700" fill="#FFFFFF" text-anchor="end">${usd(pos.exit.proceedsUsd)}</text>`;
  });
  const more = p.positions.length > MAX_ROWS ? `<text x="60" y="584" font-size="15" fill="#6F7BA6">+${p.positions.length - MAX_ROWS} more holdings</text>` : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter">
${DEFS_SVG}
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<g transform="translate(34 14) scale(0.2)">${MARK_INNER}</g>
<text x="166" y="88" font-size="38" font-weight="700" fill="#FFFFFF">Tail<tspan fill="#14F195">Watch</tspan></text>
<text x="1140" y="84" font-size="22" fill="#8E9AC4" text-anchor="end">Wallet ${esc(shortAddr(p.wallet))}</text>

<text x="60" y="176" font-size="18" font-weight="700" fill="#8E9AC4" letter-spacing="2">PAPER VALUE</text>
<text x="60" y="258" font-size="84" font-weight="700" fill="#FFFFFF">${usd(p.paperUsd)}</text>
<text x="570" y="250" font-size="60" fill="#5A668F" text-anchor="middle">→</text>
<text x="650" y="176" font-size="18" font-weight="700" fill="#8E9AC4" letter-spacing="2">REALISTIC EXIT VALUE</text>
<text x="650" y="258" font-size="84" font-weight="700" fill="${lostColor}">${usd(p.realUsd)}</text>

<rect x="60" y="288" width="${pillW.toFixed(0)}" height="40" rx="20" fill="${lostColor}" fill-opacity="0.14" stroke="${lostColor}" stroke-opacity="0.6"/>
<text x="82" y="315" font-size="20" font-weight="700" fill="${lostColor}">${esc(pill)}</text>

<text x="60" y="372" font-size="15" font-weight="700" fill="#6F7BA6" letter-spacing="2">HOLDING</text>
<text x="300" y="372" font-size="15" font-weight="700" fill="#6F7BA6" letter-spacing="2">VALUE</text>
<text x="520" y="372" font-size="15" font-weight="700" fill="#6F7BA6" letter-spacing="2">EXIT COST</text>
<text x="1140" y="372" font-size="15" font-weight="700" fill="#6F7BA6" letter-spacing="2" text-anchor="end">YOU'D GET</text>
${rows.join("\n")}
${more}

<text x="60" y="608" font-size="15" fill="#6F7BA6">Estimated by simulating a market sell of each position against CoinGecko pool liquidity. Not financial advice.</text>
<text x="1140" y="608" font-size="15" font-weight="700" fill="#8E9AC4" text-anchor="end">Data: CoinGecko</text>
</svg>`;
}

export function renderCardPng(p: Portfolio): Buffer {
  const resvg = new Resvg(renderCardSvg(p), {
    fitTo: { mode: "width", value: W },
    font: {
      fontFiles: [join(FONT_DIR, "Inter-Regular.otf"), join(FONT_DIR, "Inter-Bold.otf")],
      loadSystemFonts: false,
      defaultFontFamily: "Inter",
    },
  });
  return resvg.render().asPng();
}
