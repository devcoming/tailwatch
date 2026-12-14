import { Bot } from "grammy";
import { registerHandlers, telegramNotifier } from "./bot";
import { assertConfig, config } from "./config";
import { openDb, Store } from "./db";
import { createLLM } from "./llm";
import { Watcher } from "./watcher";

const problems = assertConfig();
if (problems.length) {
  console.error("Cannot start:\n - " + problems.join("\n - ") + "\nCopy .env.example to .env and fill it in.");
  process.exit(1);
}

const store = new Store(openDb());
const llm = createLLM();
const bot = new Bot(config.telegramToken);
const watcher = new Watcher(store, telegramNotifier(bot), llm);
registerHandlers(bot, { store, watcher, llm });

console.log(`LLM explanations: ${config.llm.anthropicKey ? `on (${config.llm.model})` : "off (using templates)"}`);
console.log(`Polling every ${config.pollIntervalSec}s`);

watcher.start();
void bot.start({ onStart: (me) => console.log(`Telegram bot @${me.username} is running`) });

const shutdown = () => {
  watcher.stop();
  void bot.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
