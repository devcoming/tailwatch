import { config } from "./config";

/** Provider-agnostic. Swap the implementation without touching the rest of the app. */
export interface LLM {
  /** Returns null on any failure, so callers always have a template fallback. */
  complete(system: string, user: string, maxTokens?: number): Promise<string | null>;
}

class AnthropicLLM implements LLM {
  async complete(system: string, user: string, maxTokens = 300): Promise<string | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.llm.timeoutMs);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": config.llm.anthropicKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.llm.model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: "user", content: user }],
        }),
      });
      if (!res.ok) {
        console.warn(`[llm] HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return null;
      }
      const json: any = await res.json();
      const text = (json.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim();
      return text || null;
    } catch (e) {
      console.warn("[llm] request failed:", (e as Error).message);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

class NoopLLM implements LLM {
  async complete(): Promise<string | null> {
    return null;
  }
}

export function createLLM(): LLM {
  return config.llm.anthropicKey ? new AnthropicLLM() : new NoopLLM();
}
