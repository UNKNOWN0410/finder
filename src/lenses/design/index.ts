import type { Lens } from "@/lib/types";
import { unsplashPhotos } from "@/lib/providers/unsplash";
import { mergeHits } from "@/lib/providers/common";

const IMAGE_HOSTS = /(^|\.)(unsplash\.com|picsum\.photos|pexels\.com|dribbble\.com|behance\.net)$/i;

export const designLens: Lens = {
  id: "design",
  name: "Design",
  tagline: "Imagery, palettes, visual references",
  accent: "#f472b6",
  routerDescription:
    "Visual design: images, photography, palettes, typography, layout, branding, UI/UX and visual references.",
  cardComponent: "design-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 365,
  async sources(ctx) {
    const [web, photos] = await Promise.allSettled([
      ctx.search(ctx.query, { limit: ctx.limit }),
      unsplashPhotos(ctx.query, 5),
    ]);
    return mergeHits(
      web.status === "fulfilled" ? web.value : [],
      photos.status === "fulfilled" ? photos.value : [],
      ctx.limit,
    );
  },
  rank(source) {
    try {
      if (IMAGE_HOSTS.test(new URL(source.url).hostname)) {
        return { delta: 0.02, reason: "Image or design reference host" };
      }
    } catch {
      // ignore
    }
    return {};
  },
};
