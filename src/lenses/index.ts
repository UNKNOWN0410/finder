import type { Lens, LensId } from "@/lib/types";
import { infoLens } from "./info";
import { documentsLens } from "./documents";
import { codingLens } from "./coding";
import { designLens } from "./design";
import { gamesLens } from "./games";
import { newsLens } from "./news";
import { stocksLens } from "./stocks";

export const LENSES: Record<LensId, Lens> = {
  info: infoLens,
  documents: documentsLens,
  coding: codingLens,
  design: designLens,
  games: gamesLens,
  news: newsLens,
  stocks: stocksLens,
};

export const LENS_LIST: Lens[] = Object.values(LENSES);

export function getLens(id: LensId): Lens {
  return LENSES[id];
}

export function lensCardId(id: LensId): string {
  return LENSES[id].cardComponent;
}
