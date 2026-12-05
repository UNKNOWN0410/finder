import type { RankedSource, SynthesisResult } from "../types";
import { shortExcerpt } from "../url";
import { guardOutput } from "./guard";
import { buildAnthropicSynthesisParams, buildSynthesisPrompt, sourcesForPrompt } from "./prompt";
import { getAnthropicClient, textFromMessage } from "./client";

export interface SynthesisInput {
  query: string;
  sources: RankedSource[];
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
  style: "default" | "simpler";
}

export interface Synthesizer {
  name: string;
  demo: boolean;
  summarize(input: SynthesisInput): Promise<SynthesisResult>;
}

function safeExcerpt(source: RankedSource): string {
  const text = source.text ?? source.snippet ?? "";
  return shortExcerpt(text, 14);
}

export class MockSynthesizer implements Synthesizer {
  name = "extractive-demo";
  demo = true;

  async summarize(input: SynthesisInput): Promise<SynthesisResult> {
    if (!input.sources.length) {
      return {
        summary: "No sources matched this request. Try broader terms, another lens, or check that the query is not too narrow for the configured corpus.",
        citations: [],
        model: this.name,
        demo: true,
        guarded: true,
        findings: [],
      };
    }
    const top = input.sources.slice(0, input.style === "simpler" ? 3 : 5);
    const bullets = top
      .map((s) => `- According to [${s.id}], ${safeExcerpt(s)} — ${s.sourceName ?? new URL(s.url).hostname}`)
      .join("\n");
    const dated = input.sources.filter((s) => s.publishedAt).length;
    const unknown = input.sources.length - dated;
    const independent = new Set(
      input.sources.map((s) => {
        try {
          return new URL(s.url).hostname.replace(/^www\./, "");
        } catch {
          return s.url;
        }
      }),
    ).size;

    const summary = [
      "**Demo synthesis.** No synthesis model key is configured, so this brief is extractive and grounded only in the retrieved snippets. It contains no model-invented claims.",
      "",
      "### What the sources indicate",
      bullets,
      "",
      "### Corroboration and gaps",
      `- ${independent} distinct host${independent === 1 ? "" : "s"} across the displayed results; corroboration credit only counts independent domains, not syndicated copies.`,
      `- Publication dates: ${dated} metadata-derived, ${unknown} unknown. Unknown dates are shown as “unknown” and are never invented.`,
      `- Rank scores are heuristic. Check the “why this rank?” panel before relying on a source.`,
      "",
      "_This is a research aid, not a verdict on truth._",
    ].join("\n");

    const guarded = guardOutput(summary, input.sources);
    return {
      summary: guarded.safeOutput,
      citations: top.map((s) => s.id),
      model: this.name,
      demo: true,
      guarded: true,
      findings: guarded.findings,
    };
  }
}

export class AnthropicSynthesizer implements Synthesizer {
  name = "anthropic";
  demo = false;

  async summarize(input: SynthesisInput): Promise<SynthesisResult> {
    const anthropic = getAnthropicClient();
    if (!anthropic) return new MockSynthesizer().summarize(input);

    const promptSources = sourcesForPrompt(input.sources.slice(0, 8));
    const prompt = buildSynthesisPrompt({
      query: input.query,
      sources: promptSources,
      style: input.style,
    });
    const params = buildAnthropicSynthesisParams({
      model: process.env.ANTHROPIC_SYNTH_MODEL?.trim() || "claude-sonnet-4-5",
      prompt,
    });

    const response = await anthropic.messages.create(params);
    const text = textFromMessage(response);
    if (!text) throw new Error("Synthesis model returned no text");

    const guarded = guardOutput(text, input.sources);
    const validIds = new Set(input.sources.map((s) => s.id));
    const citations = [...text.matchAll(/\[([S]\d+)\]/g)]
      .map((m) => m[1])
      .filter((id) => validIds.has(id));
    const uniqueCitations = [...new Set(citations)];

    return {
      summary: guarded.safeOutput,
      citations: uniqueCitations,
      model: params.model,
      demo: false,
      guarded: true,
      findings: guarded.findings,
    };
  }
}

export function defaultSynthesizer(): Synthesizer {
  return process.env.ANTHROPIC_API_KEY?.trim()
    ? new AnthropicSynthesizer()
    : new MockSynthesizer();
}
