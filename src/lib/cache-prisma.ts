import type { CacheStore, CachedPage } from "./cache";
import type { SearchResponse } from "./types";
import { db } from "./db";

export class PrismaCache implements CacheStore {
  async getSearch(key: string): Promise<SearchResponse | null> {
    try {
      const row = await db.searchCache.findUnique({ where: { key } });
      if (!row || row.expiresAt.getTime() <= Date.now()) return null;
      return JSON.parse(row.payload) as SearchResponse;
    } catch {
      return null;
    }
  }

  async setSearch(key: string, value: SearchResponse, ttlSeconds = 900): Promise<void> {
    const payload = JSON.stringify(value);
    if (payload.length > 512_000) return;
    try {
      await db.searchCache.upsert({
        where: { key },
        create: { key, payload, expiresAt: new Date(Date.now() + ttlSeconds * 1000) },
        update: { payload, expiresAt: new Date(Date.now() + ttlSeconds * 1000) },
      });
      if (Math.random() < 0.02) {
        await db.searchCache.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      }
    } catch {
      // cache is best-effort
    }
  }

  async getPage(url: string): Promise<CachedPage | null> {
    try {
      const row = await db.pageCache.findUnique({ where: { url } });
      if (!row || row.expiresAt.getTime() <= Date.now()) return null;
      return JSON.parse(row.body) as CachedPage;
    } catch {
      return null;
    }
  }

  async setPage(url: string, value: CachedPage, ttlSeconds = 86_400): Promise<void> {
    try {
      const body = JSON.stringify(value);
      if (body.length > 512_000) return;
      await db.pageCache.upsert({
        where: { url },
        create: {
          url,
          contentType: value.contentType ?? "text/html",
          body,
          fetchedAt: new Date(),
          expiresAt: new Date(Date.now() + ttlSeconds * 1000),
        },
        update: {
          body,
          fetchedAt: new Date(),
          expiresAt: new Date(Date.now() + ttlSeconds * 1000),
        },
      });
      if (Math.random() < 0.02) {
        await db.pageCache.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      }
    } catch {
      // cache is best-effort
    }
  }
}
