import type { LLM } from "./llm";

/** Always declines, so the demo exercises the template fallback path. */
export class NoopLikeLLM implements LLM {
  async complete(): Promise<string | null> {
    return null;
  }
}
