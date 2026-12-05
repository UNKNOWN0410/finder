import Anthropic from "@anthropic-ai/sdk";
import { createSafeFetch } from "../fetch/safe-fetch";

let client: Anthropic | null = null;

export function anthropicConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/**
 * The Anthropic SDK is forced through the SSRF-safe fetcher. The model itself
 * has no tools and receives no credentials.
 */
export function getAnthropicClient(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  if (!client) {
    client = new Anthropic({
      apiKey,
      maxRetries: 0,
      fetch: createSafeFetch({ timeoutMs: 60_000, maxBytes: 8 * 1024 * 1024, maxRedirects: 2 }),
    });
  }
  return client;
}

export function resetAnthropicForTests(): void {
  client = null;
}

export function textFromMessage(message: Anthropic.Message): string {
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}
