import type { Lens } from "@/lib/types";

export const infoLens: Lens = {
  id: "info",
  name: "Info",
  tagline: "General factual research",
  accent: "#c9f45b",
  routerDescription:
    "General-purpose factual research: explanations, background, science, health, policy, definitions and overviews.",
  cardComponent: "info-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 365,
  async sources(ctx) {
    return ctx.search(ctx.query, { limit: 12 });
  },
  rank() {
    return {};
  },
};
