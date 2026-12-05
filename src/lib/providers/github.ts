import { safeFetchJson } from "@/lib/fetch/safe-fetch";
import type { SearchHit } from "@/lib/types";
import { PROVIDER_MAX_BYTES, PROVIDER_TIMEOUT_MS } from "./common";

interface GitHubRepo {
  full_name?: string;
  html_url?: string;
  description?: string | null;
  stargazers_count?: number;
  language?: string | null;
  updated_at?: string;
  archived?: boolean;
  owner?: { login?: string };
}

interface GitHubSearch {
  items?: GitHubRepo[];
}

/**
 * Repository search through the SSRF-safe fetcher. Unauthenticated GitHub
 * search is limited to 10 requests/minute; a token raises it to 30/minute.
 * Docs: https://docs.github.com/en/rest/search/search
 */
export async function githubRepos(query: string, limit = 5): Promise<SearchHit[]> {
  const q = query.trim().slice(0, 256);
  if (!q) return [];
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.authorization = `Bearer ${token}`;

  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=best-match&order=desc&per_page=${Math.min(
    Math.max(limit, 1),
    10,
  )}`;
  const { data } = await safeFetchJson<GitHubSearch>(url, {
    headers,
    allowedContentTypes: ["application/json"],
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxBytes: PROVIDER_MAX_BYTES,
  });

  return (data.items ?? [])
    .filter((repo) => repo.html_url && repo.full_name)
    .map((repo) => {
      const facts = [
        repo.description?.trim(),
        typeof repo.stargazers_count === "number" ? `${repo.stargazers_count.toLocaleString("en-US")} stars` : null,
        repo.language ? `language: ${repo.language}` : null,
        repo.archived ? "archived" : null,
      ].filter(Boolean);
      return {
        url: repo.html_url as string,
        title: repo.full_name as string,
        snippet: facts.join(" · ").slice(0, 600),
        sourceName: "GitHub",
        publishedAt: repo.updated_at ?? null,
        mime: "text/html",
        dataType: "code" as const,
        meta: {
          stars: repo.stargazers_count ?? 0,
          language: repo.language ?? null,
        },
      };
    });
}
