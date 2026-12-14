import { Bot, type Context, InlineKeyboard, InputFile } from "grammy";
import { nowSec, type Store } from "./db";
import { renderCardPng, renderTokenCardPng } from "./card";
import { jupiterExitUrl } from "./exit";
import { escapeHtml, renderAlert, renderPortfolio, renderVerdict, shortAddr, usd } from "./format";
import { buildPortfolio } from "./portfolio";
import type { LLM } from "./llm";
import { buildVerdict } from "./scout";
import { classifyAddress, isValidAddress } from "./solana";
import type { Watcher } from "./watcher";
import type { AlertPayload, Watch } from "./types";

const HTML = { parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };

const WELCOME = `<b>TailWatch</b> watches the small, risky tokens in your Solana wallet and warns you in plain language, with the evidence.

<b>Commands</b>
/watch &lt;wallet or token address&gt;: start watching
/list: what you're watching
/status: paper value vs. realistic exit value
/card &lt;address&gt;: shareable image for any wallet or token (or just paste an address)
/token &lt;mint&gt;: Scout's risk check on any token
/unwatch &lt;address&gt;: stop watching

I only read public data. I never hold your funds, ask for keys, or trade.
<i>Data: CoinGecko · Not financial advice</i>`;

export function telegramNotifier(bot: Bot) {
  return async (chatId: number, alert: AlertPayload): Promise<void> => {
    const kb = new InlineKeyboard().text("🔍 Why? (Scout)", `why:${alert.id}`).text("🔕 Mute 24h", `mute:${alert.id}`);
    // Only wallet alerts have a position to exit. The user signs the swap themselves on Jupiter.
    if (alert.position) kb.row().url("⚡ Exit via Jupiter", jupiterExitUrl(alert.token.mint));
    await bot.api.sendMessage(chatId, renderAlert(alert), { ...HTML, reply_markup: kb });
  };
}

export function registerHandlers(bot: Bot, deps: { store: Store; watcher: Watcher; llm: LLM }): void {
  const { store, watcher, llm } = deps;

  /** Builds and sends a card for ANY address: a wallet gets paper-vs-exit value, a token gets a risk and exit ladder card. */
  async function sendCard(ctx: Context, chatId: number, address: string) {
    const kind = await classifyAddress(address).catch(() => "invalid" as const);
    if (kind === "invalid") return ctx.reply("That doesn't look like a valid Solana address.");

    if (kind === "token") {
      await ctx.reply("Building the token card…");
      const verdict = await buildVerdict(llm, address);
      const png = renderTokenCardPng(verdict);
      const caption = `${verdict.symbol || shortAddr(address)}: risk ${verdict.riskLevel}, liquidity ${usd(Number(verdict.facts.liquidityUsd ?? NaN))}. Estimated from CoinGecko and Solana RPC. Not financial advice.`;
      return ctx.replyWithPhoto(new InputFile(png, "tailwatch-token-card.png"), { caption });
    }

    await ctx.reply("Building the wallet card…");
    // A transient watch: nothing is saved and no alerts are sent, we only want the numbers.
    const transient: Watch = { id: 0, chatId, kind: "wallet", address, createdAt: nowSec() };
    const rows = await watcher.scan([transient], { alert: false }).catch(() => []);
    const p = buildPortfolio(address, rows);
    if (!p.counted) {
      return ctx.reply("I couldn't find long-tail holdings with liquidity data in that wallet (only major tokens, dust under $5, or tokens CoinGecko doesn't track).");
    }
    const caption = `Paper value ${usd(p.paperUsd)} → realistic exit ${usd(p.realUsd)}. Estimated from CoinGecko pool liquidity. Not financial advice.`;
    return ctx.replyWithPhoto(new InputFile(renderCardPng(p), "tailwatch-card.png"), { caption });
  }

  bot.command("start", (ctx) => ctx.reply(WELCOME, HTML));
  bot.command("help", (ctx) => ctx.reply(WELCOME, HTML));

  bot.command("watch", async (ctx) => {
    const address = ctx.match.trim();
    if (!address) return ctx.reply("Send it like this: /watch &lt;wallet or token address&gt;", HTML);
    const kind = await classifyAddress(address).catch(() => "invalid" as const);
    if (kind === "invalid") return ctx.reply("That doesn't look like a valid Solana address.");

    const watch = store.addWatch(ctx.chat.id, kind, address);
    await ctx.reply(
      kind === "wallet"
        ? `Watching wallet <code>${shortAddr(address)}</code>. Reading holdings and taking a baseline…`
        : `Watching token <code>${shortAddr(address)}</code>. Taking a baseline…`,
      HTML,
    );
    const rows = await watcher.scan([watch]).catch(() => []);
    if (!rows.length) {
      return ctx.reply(
        kind === "wallet"
          ? "No long-tail tokens found in that wallet (empty wallet, only major tokens, or nothing CoinGecko tracks). Try /watch with a token address to see it work."
          : "CoinGecko has no market data for that token yet.",
      );
    }
    if (kind === "wallet") {
      const p = buildPortfolio(address, rows);
      return ctx.reply(`Baseline saved. I'll alert you when something important changes.\n\n${renderPortfolio(p)}\n\nTry /card for a shareable image.`, HTML);
    }
    const lines = rows.slice(0, 15).map((r) => `• <b>${escapeHtml(r.snapshot.symbol || shortAddr(r.snapshot.mint))}</b>: pool liquidity ${usd(r.snapshot.liquidityUsd)} · 24h vol ${usd(r.snapshot.volume24hUsd)}`);
    return ctx.reply(`Baseline saved. I'll alert you when something important changes.\n\n${lines.join("\n")}`, HTML);
  });

  bot.command("unwatch", (ctx) => {
    const address = ctx.match.trim();
    return ctx.reply(store.removeWatch(ctx.chat.id, address) ? "Stopped watching." : "You're not watching that address.");
  });

  bot.command("list", (ctx) => {
    const ws = store.listWatches(ctx.chat.id);
    if (!ws.length) return ctx.reply("You're not watching anything yet. Use /watch <address>.");
    return ctx.reply(ws.map((w) => `• ${w.kind}: <code>${w.address}</code>`).join("\n"), HTML);
  });

  bot.command("status", async (ctx) => {
    const ws = store.listWatches(ctx.chat.id);
    if (!ws.length) return ctx.reply("You're not watching anything yet. Use /watch <address>.");
    await ctx.reply("Checking now…");
    const rows = await watcher.scan(ws).catch(() => []);
    if (!rows.length) return ctx.reply("No long-tail tokens to report on right now.");
    for (const w of ws.filter((x) => x.kind === "wallet")) {
      const p = buildPortfolio(w.address, rows);
      if (p.positions.length) await ctx.reply(`<b>Wallet ${shortAddr(w.address)}</b>\n${renderPortfolio(p)}`, HTML);
    }
    const tokenLines = rows
      .filter((r) => r.watch.kind === "token")
      .map((r) => `• <b>${escapeHtml(r.snapshot.symbol || shortAddr(r.snapshot.mint))}</b>: liquidity ${usd(r.snapshot.liquidityUsd)} · 24h vol ${usd(r.snapshot.volume24hUsd)}`);
    if (tokenLines.length) await ctx.reply(`<b>Watched tokens</b>\n${tokenLines.join("\n")}\n\n<i>Data: CoinGecko</i>`, HTML);
  });

  bot.command("card", async (ctx) => {
    const typed = ctx.match.trim();
    if (typed) return sendCard(ctx, ctx.chat.id, typed);
    // No address given: use what the person is already watching (wallet first, then token).
    const watches = store.listWatches(ctx.chat.id);
    const pick = watches.find((w) => w.kind === "wallet") ?? watches[0];
    if (!pick) return ctx.reply("Send /card followed by any wallet or token address, or just paste an address here.");
    return sendCard(ctx, ctx.chat.id, pick.address);
  });

  bot.command("token", async (ctx) => {
    const mint = ctx.match.trim();
    if (!isValidAddress(mint)) return ctx.reply("Send it like this: /token <mint address>");
    await ctx.reply("Running Scout…");
    const verdict = await buildVerdict(llm, mint);
    return ctx.reply(renderVerdict(verdict), HTML);
  });

  bot.callbackQuery(/^why:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Running Scout…" });
    const alert = store.getAlert(ctx.match[1]);
    if (!alert) return ctx.reply("I can't find that alert anymore.");
    const verdict = await buildVerdict(llm, alert.token.mint);
    return ctx.reply(renderVerdict(verdict), HTML);
  });

  bot.callbackQuery(/^mute:(.+)$/, async (ctx) => {
    const alert = store.getAlert(ctx.match[1]);
    if (!alert) return ctx.answerCallbackQuery({ text: "Alert not found." });
    store.mute(alert.chatId, alert.token.mint, nowSec() + 24 * 3600);
    return ctx.answerCallbackQuery({ text: `Muted ${alert.token.symbol || "token"} for 24h.` });
  });

  // Paste any address with no command and get its card. Unknown commands get a hint instead of silence.
  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (isValidAddress(text)) return sendCard(ctx, ctx.chat.id, text);
    if (text.startsWith("/")) return ctx.reply("I don't know that command. Send /start to see what I can do.");
  });

  bot.catch((err) => console.error("[bot] error:", err.message));
}
