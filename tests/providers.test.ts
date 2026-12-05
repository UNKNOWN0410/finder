import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/fetch/safe-fetch", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/fetch/safe-fetch")>();
  return {
    ...original,
    safeFetchJson: vi.fn(),
    safeFetchText: vi.fn(),
  };
});

import { safeFetchJson, safeFetchText } from "@/lib/fetch/safe-fetch";
import { mergeHits, tokenizeQuery } from "@/lib/providers/common";
import { githubRepos } from "@/lib/providers/github";
import { newsApiArticles, parseFeed, rssItems } from "@/lib/providers/news";
import { rawgGames } from "@/lib/providers/rawg";
import { unsplashPhotos } from "@/lib/providers/unsplash";

const fetchJson = vi.mocked(safeFetchJson);
const fetchText = vi.mocked(safeFetchText);

const savedEnv = { ...process.env };

beforeEach(() => {
  fetchJson.mockReset();
  fetchText.mockReset();
  delete process.env.GITHUB_TOKEN;
  delete process.env.UNSPLASH_ACCESS_KEY;
  delete process.env.RAWG_API_KEY;
  delete process.env.NEWS_API_KEY;
  delete process.env.NEWS_RSS_URLS;
});

afterEach(() => {
  process.env = { ...savedEnv };
});

describe("provider hit merging", () => {
  it("keeps first-seen order, dedupes URLs and caps the list", () => {
    const merged = mergeHits(
      [
        { url: "https://a.example/1", title: "a", snippet: "" },
        { url: "https://b.example/2", title: "b", snippet: "" },
      ],
      [
        { url: "https://b.example/2", title: "duplicate", snippet: "" },
        { url: "https://c.example/3", title: "c", snippet: "" },
      ],
      2,
    );
    expect(merged.map((hit) => hit.url)).toEqual(["https://a.example/1", "https://b.example/2"]);
  });

  it("tokenises queries without stop-word noise", () => {
    expect(tokenizeQuery("What is the best LLM guardrail?")).toEqual(["llm", "guardrail"]);
  });
});

describe("GitHub provider", () => {
  it("returns nothing without a query", async () => {
    expect(await githubRepos("   ")).toEqual([]);
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("maps repository facts and sends the token when configured", async () => {
    process.env.GITHUB_TOKEN = "ghp_example_token_value";
    fetchJson.mockResolvedValue({
      status: 200,
      finalUrl: "https://api.github.com/search/repositories",
      data: {
        items: [
          {
            full_name: "vercel/next.js",
            html_url: "https://github.com/vercel/next.js",
            description: "The React Framework",
            stargazers_count: 123456,
            language: "JavaScript",
            updated_at: "2025-01-02T03:04:05Z",
            archived: false,
          },
        ],
      },
    });

    const hits = await githubRepos("next.js framework", 3);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      url: "https://github.com/vercel/next.js",
      title: "vercel/next.js",
      sourceName: "GitHub",
      dataType: "code",
      publishedAt: "2025-01-02T03:04:05Z",
    });
    expect(hits[0].snippet).toContain("123,456 stars");
    const [, options] = fetchJson.mock.calls[0];
    expect(options?.headers?.authorization).toBe("Bearer ghp_example_token_value");
    expect(options?.allowedContentTypes).toEqual(["application/json"]);
    expect(fetchJson.mock.calls[0][0]).toContain("api.github.com/search/repositories");
  });
});

describe("Unsplash provider", () => {
  it("is disabled without an access key", async () => {
    expect(await unsplashPhotos("minimal poster")).toEqual([]);
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("keeps attribution metadata and the Unsplash page URL", async () => {
    process.env.UNSPLASH_ACCESS_KEY = "demo-key";
    fetchJson.mockResolvedValue({
      status: 200,
      finalUrl: "https://api.unsplash.com/search/photos",
      data: {
        results: [
          {
            id: "abc",
            alt_description: "green leaf",
            created_at: "2024-05-01T00:00:00Z",
            width: 4000,
            height: 3000,
            urls: { small: "https://images.unsplash.com/photo-1?w=400" },
            links: { html: "https://unsplash.com/photos/abc" },
            user: { name: "Ada", links: { html: "https://unsplash.com/@ada" } },
          },
        ],
      },
    });

    const hits = await unsplashPhotos("leaf", 4);
    expect(hits[0]).toMatchObject({
      url: "https://unsplash.com/photos/abc?utm_source=finder&utm_medium=referral",
      title: "green leaf",
      dataType: "image",
    });
    expect(hits[0].snippet).toContain("Photo by Ada on Unsplash");
    expect(hits[0].meta?.preview).toContain("images.unsplash.com");
    expect(fetchJson.mock.calls[0][1]?.headers?.authorization).toBe("Client-ID demo-key");
  });
});

describe("RAWG provider", () => {
  it("is disabled without a key", async () => {
    expect(await rawgGames("hades")).toEqual([]);
  });

  it("maps only facts the API returned", async () => {
    process.env.RAWG_API_KEY = "rawg-key";
    fetchJson.mockResolvedValue({
      status: 200,
      finalUrl: "https://api.rawg.io/api/games",
      data: {
        results: [
          {
            name: "Hades",
            slug: "hades",
            released: "2020-09-17",
            metacritic: 93,
            rating: 4.4,
            background_image: "https://media.rawg.io/hades.jpg",
            platforms: [{ platform: { name: "PC" } }, { platform: { name: "Nintendo Switch" } }],
          },
        ],
      },
    });
    const hits = await rawgGames("hades", 3);
    expect(hits[0]).toMatchObject({
      url: "https://rawg.io/games/hades",
      title: "Hades",
      publishedAt: "2020-09-17",
      sourceName: "RAWG",
    });
    expect(hits[0].snippet).toContain("PC, Nintendo Switch");
    expect(hits[0].snippet).toContain("Metacritic 93");
    expect(fetchJson.mock.calls[0][0]).toContain("key=rawg-key");
  });
});

describe("News provider", () => {
  it("filters removed articles and is disabled without a key", async () => {
    expect(await newsApiArticles("ai policy")).toEqual([]);

    process.env.NEWS_API_KEY = "news-key";
    fetchJson.mockResolvedValue({
      status: 200,
      finalUrl: "https://newsapi.org/v2/everything",
      data: {
        articles: [
          { title: "[Removed]", url: "https://example.com/removed", description: "" },
          {
            title: "Regulator publishes guidance",
            url: "https://example.com/guidance",
            description: "A short description.",
            publishedAt: "2025-02-03T04:05:06Z",
            source: { name: "Example Wire" },
          },
        ],
      },
    });
    const hits = await newsApiArticles("ai policy", 5);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      url: "https://example.com/guidance",
      sourceName: "Example Wire",
      publishedAt: "2025-02-03T04:05:06Z",
    });
  });

  it("parses RSS and Atom without trusting non-http links", () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel>
      <item><title>First &amp; foremost</title><link>https://news.example/first</link><description>&lt;p&gt;Hello &lt;b&gt;world&lt;/b&gt;&lt;/p&gt;</description><pubDate>Mon, 03 Feb 2025 04:05:06 GMT</pubDate></item>
      <item><title>Bad link</title><link>javascript:alert(1)</link><description>nope</description></item>
    </channel></rss>`;
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <entry><title>Atom entry</title><link href="https://news.example/atom"/><summary>Summary text</summary><updated>2025-02-04T00:00:00Z</updated></entry>
    </feed>`;

    const rssHits = parseFeed(rss, "rss.example", 5);
    expect(rssHits).toHaveLength(1);
    expect(rssHits[0].title).toBe("First & foremost");
    expect(rssHits[0].snippet).toBe("Hello world");
    expect(rssHits[0].publishedAt).toContain("2025");

    const atomHits = parseFeed(atom, "atom.example", 5);
    expect(atomHits[0]).toMatchObject({ url: "https://news.example/atom", title: "Atom entry" });
  });

  it("keyword-filters configured feeds and sorts newest first", async () => {
    process.env.NEWS_RSS_URLS = "https://feed.example/rss";
    fetchText.mockResolvedValue({
      status: 200,
      contentType: "application/rss+xml",
      finalUrl: "https://feed.example/rss",
      text: `<rss><channel>
        <item><title>Old AI story</title><link>https://feed.example/old</link><description>ai</description><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></item>
        <item><title>New AI story</title><link>https://feed.example/new</link><description>ai</description><pubDate>Tue, 04 Feb 2025 00:00:00 GMT</pubDate></item>
        <item><title>Sports</title><link>https://feed.example/sport</link><description>football</description><pubDate>Wed, 05 Feb 2025 00:00:00 GMT</pubDate></item>
      </channel></rss>`,
    });
    const hits = await rssItems("ai policy", 5);
    expect(hits.map((hit) => hit.url)).toEqual(["https://feed.example/new", "https://feed.example/old"]);
    expect(fetchText).toHaveBeenCalledTimes(1);
  });
});
