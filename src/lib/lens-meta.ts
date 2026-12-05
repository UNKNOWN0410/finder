import type { LensId } from "./types";

export interface LensMeta {
  id: LensId;
  name: string;
  color: string;
  short: string;
  description: string;
}

export const LENS_META: Record<LensId, LensMeta> = {
  info: {
    id: "info",
    name: "Info",
    short: "Info",
    color: "#7dd3fc",
    description: "General web research, explainers, primary pages",
  },
  documents: {
    id: "documents",
    name: "Documents",
    short: "Docs",
    color: "#c9f45b",
    description: "PDFs, reports, standards, datasets",
  },
  coding: {
    id: "coding",
    name: "Coding",
    short: "Code",
    color: "#a5b4fc",
    description: "Repos, registries, API docs",
  },
  design: {
    id: "design",
    name: "Design",
    short: "Design",
    color: "#f0abfc",
    description: "Visual references and palettes",
  },
  games: {
    id: "games",
    name: "Games",
    short: "Games",
    color: "#fda4af",
    description: "Titles, studios, release metadata",
  },
  news: {
    id: "news",
    name: "News",
    short: "News",
    color: "#ffb454",
    description: "Current reporting, clustered by event",
  },
  stocks: {
    id: "stocks",
    name: "Stocks",
    short: "Stocks",
    color: "#86efac",
    description: "Quotes and filings — delayed, not advice",
  },
};

export const LENS_LIST = Object.values(LENS_META);

export function lensMeta(id: string): LensMeta {
  return LENS_META[id as LensId] ?? LENS_META.info;
}
