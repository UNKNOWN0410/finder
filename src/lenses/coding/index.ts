import type { Lens } from "@/lib/types";
import { githubRepos } from "@/lib/providers/github";
import { mergeHits } from "@/lib/providers/common";

const CODE_HOSTS = /(^|\.)(github\.com|gitlab\.com|npmjs\.com|pypi\.org|nodejs\.org|developer\.mozilla\.org|nextjs\.org|stackoverflow\.com)$/i;

export const codingLens: Lens = {
  id: "coding",
  name: "Coding",
  tagline: "Docs, repos, registries",
  accent: "#a78bfa",
  routerDescription:
    "Software engineering: source code, repositories, package registries, API documentation, frameworks, bugs and implementation details.",
  cardComponent: "coding-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 365,
  async sources(ctx) {
    const [web, repos] = await Promise.allSettled([
      ctx.search(ctx.query, { limit: ctx.limit }),
      githubRepos(ctx.query, 5),
    ]);
    return mergeHits(
      web.status === "fulfilled" ? web.value : [],
      repos.status === "fulfilled" ? repos.value : [],
      ctx.limit,
    );
  },
  rank(source) {
    try {
      const host = new URL(source.url).hostname;
      if (CODE_HOSTS.test(host)) {
        return { delta: 0.03, reason: "Primary code or documentation host" };
      }
    } catch {
      // ignore
    }
    return {};
  },
};
