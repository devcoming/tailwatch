# TailWatch

Watches the small, risky tokens in a Solana wallet and warns you in plain language, with evidence.
Fixed rules decide when to alert. The LLM only writes the explanation. It never holds funds, signs, or trades.

## Run it

```bash
npm install
cp .env.example .env      # fill in TELEGRAM_BOT_TOKEN, COINGECKO_API_KEY, SOLANA_RPC_URL
npm run demo              # offline: replays a liquidity collapse, no keys needed
npm test                  # rules, windows, number-grounding guard, Scout flags
npm start                 # bot + watcher
```

In Telegram: `/watch <wallet or token address>`, `/status`, `/card`, `/token <mint>`, `/list`, `/unwatch <address>`.
`ANTHROPIC_API_KEY` is optional. Without it, alerts use built-in explanation templates.

## How it works

| Layer | File | Job |
|---|---|---|
| Read | `solana.ts` | Wallet holdings, mint/freeze authority, top-4 holder share (plain JSON-RPC) |
| Data | `coingecko.ts` | `/onchain/networks/solana/tokens/multi/{addresses}` in batches; `/tokens/{mint}?include=top_pools` for Scout |
| Memory | `db.ts` | Built-in `node:sqlite` (no native build needed). `snapshots` shared across users; alerts, cooldowns, mutes |
| Decide | `rules.ts` | Pure functions. Liquidity, volume, concentration, authority change |
| Explain | `explain.ts`, `llm.ts` | Deterministic headline carries every number; LLM text is rejected if it adds a number |
| Research | `scout.ts` | Deterministic red flags with evidence; LLM only writes the summary |
| Deliver | `bot.ts`, `watcher.ts` | Telegram cards with "Why? (Scout)" and "Mute 24h" buttons |

Frozen contracts (alert payload, verdict JSON) live in `src/types.ts`. Change them only by team agreement.

## Paper value vs. realistic exit value

For every holding we estimate what a market sell of the whole position would return, then add it up per wallet:
`Paper value $4.7K → realistic exit $4.4K`. Alerts carry the same estimate, `/status` shows it, and `/card` renders it as a shareable PNG.

- Model (`src/exit.ts`): the token's pooled reserves are treated as one constant-product pool. If your position is a fraction `s` of the reserves, price impact is `s / (1 + s)`, plus an assumed 0.3% swap fee (`EXIT_FEE_BPS`).
- It is an **estimate**. Concentrated-liquidity pools, routing and MEV change real results, so every screen says "estimated".
- New rule `EXIT_COST_UP`: the same position got 5+ points more expensive to sell in 3h, costs 10%+ now, and the extra cost is $25+. It stays silent when a liquidity-drop alert already covers the event.
- Alerts on wallet positions get an **Exit via Jupiter** button that opens the swap page with the token and USDC preselected. You sign it yourself; the bot never touches funds. The link format is `JUPITER_SWAP_URL` (default `https://jup.ag/swap/{input}-{output}`); tap it once with a real token to confirm it opens correctly.
- The card is drawn in code (`src/card.ts`, `@resvg/resvg-js`, bundled Inter font in `assets/fonts`), so it needs no image-AI key and prints exact numbers.

## Running it 24/7

The bot only works while its process is running. On your laptop that stops when it sleeps or shuts down.
Move it to an always-on machine:

1. **Container host** (Railway, Render, Fly.io): connect this GitHub repo, set the variables from `.env.example`
   in the host's settings (never commit `.env`), and attach a **persistent volume mounted at `/data`**.
   Without a volume, the database resets on every deploy and the rules lose the history they need.
2. **VPS** (any small Linux server): install Node 22+, clone the repo, create `.env`, then
   `npm ci && npx pm2 start "npm start" --name tailwatch && npx pm2 save`.
3. A `Dockerfile` is included: `docker build -t tailwatch . && docker run -d --env-file .env -v tailwatch-data:/data tailwatch`.

Serverless hosts such as Vercel cannot run this bot, because it needs one long-running process.

## Cards for any address

`/card <address>` or simply pasting an address into the chat returns an image:
a **wallet** gets paper value vs. realistic exit value; a **token** gets a risk badge, key numbers, red flags and an
exit ladder ("if you sold $100 / $1K / $10K / $100K, you'd get about…").

## Rule thresholds (all overridable via env, see `src/config.ts`)

- Liquidity down 40%+ in 3h **and** $5,000+ lost (critical at 60%+)
- 24h volume down 70%+, only if prior volume was $10,000+
- Top-4 holder share up 15+ points in 24h
- Mint or freeze authority changed (critical if one became active)
- Exit cost up 5+ points in 3h, now 10%+, and $25+ extra cost (see above)

A rule is skipped, not guessed, when there is no honest snapshot from that far back (for example after downtime).

## Things to know

- **Long-tail filter:** CoinGecko must know the token, FDV must be under `LONG_TAIL_MAX_FDV_USD` (default $250M), the position must be over `MIN_POSITION_USD`, and stablecoins/majors are excluded by mint list. This replaces a "top 100 by market cap" lookup, which would cost extra calls.
- **Warm-up:** alerts need history. A fresh watch only takes a baseline; the 3h liquidity rule can first fire about 3 hours later.
- **Liquidity** is CoinGecko's `total_reserve_in_usd`: the token's own reserves across its pools, not both sides of a pair. "Position share" is measured against that.
- **Concentration** may include the pool's own vault, which is why it alerts on the change, not the level.
- **Verified against CoinGecko docs:** the `tokens/multi` endpoint, pro base URL, and `x-cg-pro-api-key` header.
- **Not verified here (no network in the build sandbox):** live calls to CoinGecko, Solana RPC and Telegram, and the `pool_created_at` field. Run `/token <mint>` once with real keys and check the output before relying on it.
- If your key is on a different plan host, change `COINGECKO_BASE_URL` and `COINGECKO_KEY_HEADER`.
- 
How CoinGecko API is used
Tailwatch uses CoinGecko onchain data as its core signal source. It polls the Solana onchain token endpoints (tokens/multi in batches, and token top pools for Scout) for liquidity reserves, volume and holder metrics, snapshots them in SQLite, and compares each snapshot against history to detect deterioration — liquidity drops, volume collapse and concentration rises — rather than just reporting a price.

How Solana is used
Tailwatch monitors Solana wallets and tokens. Via a Solana RPC it reads wallet holdings, mint/freeze authority and top-holder concentration, alongside CoinGecko's Solana onchain data, and alerts when authority or concentration changes put a holding at risk.

## Next up

1. WebSocket stream from CoinGecko for faster detection (polling is the guaranteed path today)
2. Daily digest message
3. MCP wrapper around `scout.ts` and `rules.ts`
4. Small web dashboard: wallet input, holdings with status, alert feed
