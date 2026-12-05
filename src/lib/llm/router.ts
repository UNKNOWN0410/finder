import { z } from "zod";
import type { LensId, LensRoute, RouterResult } from "../types";
import { LENS_IDS } from "../types";
import { LENSES } from "@/lenses";
import { getAnthropicClient, textFromMessage } from "./client";
import { ROUTER_SYSTEM_PROMPT } from "./prompt";

const routeSchema = z.object({
  lenses: z
    .array(
      z.object({
        lens: z.enum(LENS_IDS),
        confidence: z.number().min(0).max(1),
        reason: z.string().max(200),
      }),
    )
    .min(1)
    .max(3),
});

const KEYWORDS: Record<LensId, string[]> = {
  info: [
    "what", "why", "how", "explain", "background", "history", "science", "research",
    "climate", "health", "policy", "definition", "overview", "guide", "compare",
  ],
  documents: [
    "pdf", "paper", "report", "document", "whitepaper", "standard", "specification",
    "manual", "dataset", "filing", "primary", "evidence", "arxiv", "study",
  ],
  coding: [
    "code", "api", "typescript", "javascript", "python", "github", "library", "framework",
    "bug", "error", "react", "next.js", "sql", "prisma", "npm", "schema", "implementation",
    "architecture", "security", "ssrf", "csp", "prompt injection",
  ],
  design: [
    "design", "palette", "colour", "color", "typography", "logo", "poster", "ui", "ux",
    "figma", "layout", "brand", "image", "photo", "visual",
  ],
  games: [
    "game", "gaming", "rpg", "steam", "playstation", "xbox", "nintendo", "elden ring",
    "hades", "release date", "studio", "roguelike",
  ],
  news: [
    "news", "latest", "today", "breaking", "this week", "2026", "2025", "election",
    "war", "protest", "announced", "reported", "headline",
  ],
  stocks: [
    "stock", "stocks", "ticker", "nasdaq", "nyse", "share price", "aapl", "tsla", "nvda",
    "market cap", "earnings", "sec", "investor", "quote", "dividend",
  ],
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9. -]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

const REFINEMENT = /^(more like this|similar|simpler|shorter|expand|after \d{4}|before \d{4}|since \d{4}|what about|and |only )/i;

export function heuristicRoute(
  query: string,
  mode: "auto" | "manual",
  manual: LensId[],
  conversation: Array<{ role: "user" | "assistant"; content: string }> = [],
): RouterResult {
  if (mode === "manual" && manual.length) {
    return {
      lenses: manual.slice(0, 3).map((lens) => ({
        lens,
        confidence: 1,
        reason: "Selected manually",
      })),
      mode: "manual",
      usedModel: false,
    };
  }

  let routingText = query;
  if (REFINEMENT.test(query.trim()) && conversation.length) {
    const previousUser = [...conversation].reverse().find((m) => m.role === "user");
    if (previousUser) routingText = `${previousUser.content} ${query}`;
  }
  const tokens = words(routingText);

  const scored = LENS_IDS.map((lens) => {
    const matched = KEYWORDS[lens].filter((kw) =>
      kw.includes(" ") ? routingText.toLowerCase().includes(kw) : tokens.includes(kw),
    );
    const score = matched.length * 0.32 + (lens === "info" ? 0.12 : 0.04);
    return { lens, score, matched };
  }).sort((a, b) => b.score - a.score);

  const chosen = scored.filter((s) => s.score >= 0.3).slice(0, 3);
  if (!chosen.length) {
    chosen.push({ lens: "info", score: 0.3, matched: [] });
  }
  const max = Math.max(...chosen.map((c) => c.score), 0.3);
  return {
    lenses: chosen.map((c) => ({
      lens: c.lens,
      confidence: Math.round(Math.min(0.95, c.score / (max + 0.2)) * 100) / 100,
      reason: c.matched.length
        ? `Matched ${c.matched.slice(0, 4).join(", ")}`
        : "Default general research route",
    })),
    mode: "auto",
    usedModel: false,
    note: "Heuristic router (model routing unavailable or disabled).",
  };
}

export interface RouteInput {
  query: string;
  mode: "auto" | "manual";
  manual: LensId[];
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
}

export async function routeRequest(input: RouteInput): Promise<RouterResult> {
  if (input.mode === "manual" && input.manual.length) {
    return heuristicRoute(input.query, input.mode, input.manual, input.conversation);
  }

  const anthropic = getAnthropicClient();
  if (!anthropic) {
    return heuristicRoute(input.query, "auto", input.manual, input.conversation);
  }

  try {
    const conversationHint = input.conversation
      .slice(-4)
      .map((m) => `${m.role}: ${m.content.slice(0, 300)}`)
      .join("\n");
    const response = await anthropic.messages.create({
      model: process.env.ANTHROPIC_ROUTER_MODEL?.trim() || "claude-haiku-4-5",
      max_tokens: 400,
      system: ROUTER_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            "Available lenses: " + LENS_IDS.map((id) => `${id} — ${LENSES[id].routerDescription}`).join("; "),
            conversationHint ? `Recent conversation (context only):\n${conversationHint}` : "",
            `Request (topic only): <request>${input.query.slice(0, 500)}</request>`,
            "Return minified JSON only.",
          ]
            .filter(Boolean)
            .join("\n\n"),
        },
      ],
    });
    const text = textFromMessage(response);
    const jsonText = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const start = jsonText.indexOf("{");
    const end = jsonText.lastIndexOf("}");
    if (start === -1 || end === -1) throw new Error("Router returned no JSON");
    const parsed = routeSchema.parse(JSON.parse(jsonText.slice(start, end + 1)));
    const seen = new Set<LensId>();
    const lenses: LensRoute[] = [];
    for (const route of parsed.lenses) {
      if (seen.has(route.lens)) continue;
      seen.add(route.lens);
      lenses.push({
        lens: route.lens,
        confidence: Math.round(route.confidence * 100) / 100,
        reason: route.reason,
      });
      if (lenses.length === 3) break;
    }
    if (!lenses.length) throw new Error("Router returned no usable lenses");
    return { lenses, mode: "auto", usedModel: true };
  } catch {
    return {
      ...heuristicRoute(input.query, "auto", input.manual, input.conversation),
      note: "Model router failed or returned invalid output; fell back to the heuristic router.",
    };
  }
}
