import { translate } from "../../i18n/texts";
import { chosenLanguage } from "../text";
import { ASSISTANT_PAGES, DEFAULT_LANGUAGE } from "@stockai/shared";
import { z } from "zod";
import { getEnv } from "../env";

/**
 * Swappable language model (spec §2 `AssistantProvider`). It gets text and returns text. It has no tools: it cannot
 * read the database, change stock, create an order or reach a wallet.
 */
export interface AssistantProvider {
  readonly name: "deepseek" | "mock";
  complete(input: AssistantPrompt): Promise<AssistantReply>;
}
export type AssistantPrompt = { system: string; turns: { role: "user" | "assistant"; content: string }[] };
export type AssistantReply = { answer: string; pages: (typeof ASSISTANT_PAGES)[number][]; inputTokens: number; outputTokens: number };

/** Message holds a reason code only: no key, prompt or response body. */
export class AssistantError extends Error {
  constructor(readonly reason: string) {
    super(`assistant: ${reason}`);
    this.name = "AssistantError";
  }
}

const replySchema = z.object({
  answer: z.string().trim().min(1).max(4000),
  // an unknown page is dropped, not an error
  pages: z.array(z.string()).catch([]).default([]),
});
const envelopeSchema = z.object({
  choices: z.array(z.object({ finish_reason: z.string().nullish(), message: z.object({ content: z.string().nullish() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number().catch(0), completion_tokens: z.number().catch(0) }).partial().nullish(),
});

/** The host is fixed in code, so a changed setting can never send store figures somewhere else. */
const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const TIMEOUT_MS = 25_000;
const MAX_OUTPUT_TOKENS = 900;

export class DeepSeekProvider implements AssistantProvider {
  readonly name = "deepseek" as const;
  constructor(
    private readonly apiKey: string,
    private readonly model = "deepseek-flash",
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async complete(input: AssistantPrompt): Promise<AssistantReply> {
    const first = await this.once(input);
    // JSON mode sometimes returns blank or broken text (documented by DeepSeek): one more try, then give up
    const reply = first ?? (await this.once(input));
    if (!reply) throw new AssistantError("UNREADABLE_REPLY");
    return reply;
  }

  private async once(input: AssistantPrompt): Promise<AssistantReply | null> {
    let res: Response;
    let body: unknown;
    try {
      res = await this.fetchFn(DEEPSEEK_URL, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          // earlier answers go back in the shape the model must answer in: after plain text it returns a blank page in JSON mode
          messages: [{ role: "system", content: input.system }, ...input.turns.map((x) => (x.role === "assistant" ? { ...x, content: JSON.stringify({ answer: x.content, pages: [] }) } : x))],
          thinking: { type: "disabled" },
          response_format: { type: "json_object" },
          max_tokens: MAX_OUTPUT_TOKENS,
          temperature: 0.2,
          stream: false,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = res.ok ? await res.json() : null;
    } catch (e) {
      throw new AssistantError((e as Error)?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK");
    }
    if (!res.ok) throw new AssistantError(`HTTP_${res.status}`);
    const env = envelopeSchema.safeParse(body);
    if (!env.success) return null;
    const parsed = parseReply(env.data.choices[0]!.message.content ?? "");
    if (!parsed) return null;
    return { ...parsed, inputTokens: env.data.usage?.prompt_tokens ?? 0, outputTokens: env.data.usage?.completion_tokens ?? 0 };
  }
}

export function parseReply(content: string): Pick<AssistantReply, "answer" | "pages"> | null {
  try {
    const r = replySchema.parse(JSON.parse(content));
    const pages = ASSISTANT_PAGES.filter((p) => r.pages.includes(p)).slice(0, 3);
    // shown as plain text: Markdown marks would only be noise
    return { answer: r.answer.replace(/\*\*|__|^#+\s*/gm, "").trim(), pages };
  } catch {
    return null;
  }
}

/** Local development and tests: a fixed text, labelled DEMO on the page. Never available on a hosted deployment. */
export class MockProvider implements AssistantProvider {
  readonly name = "mock" as const;
  async complete(): Promise<AssistantReply> {
    return { answer: translate((await chosenLanguage()) ?? DEFAULT_LANGUAGE, "assistant.mockAnswer"), pages: ["recommendations"], inputTokens: 0, outputTokens: 0 };
  }
}

export function assistantProvider(mode: "deepseek" | "mock"): AssistantProvider {
  const e = getEnv();
  return mode === "mock" ? new MockProvider() : new DeepSeekProvider(e.LLM_API_KEY, e.LLM_MODEL || undefined);
}
