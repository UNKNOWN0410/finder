import type { Lens } from "@/lib/types";

export const documentsLens: Lens = {
  id: "documents",
  name: "Documents",
  tagline: "Reports, papers, standards, datasets",
  accent: "#7dd3fc",
  routerDescription:
    "Documents and primary material: PDFs, reports, papers, standards, manuals, datasets and filings.",
  cardComponent: "documents-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 730,
  async sources(ctx) {
    return ctx.search(ctx.query, { limit: 12 });
  },
  rank() {
    return { halfLifeDays: 730 };
  },
};
