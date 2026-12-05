import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { encryptJson } from "@/lib/crypto";
import { emptyBoardState, getBoardAccess } from "@/lib/boards";
import { consumeExtensionToken, hashExtensionToken } from "@/lib/extension";
import { requireCsrf, clientIp, demoAuthEnabled, type SessionInfo } from "@/lib/auth";

const userIds: string[] = [];
const boardIds: string[] = [];

async function makeUser(label: string) {
  const user = await db.user.create({
    data: { email: `${label}-${randomUUID()}@example.com`, name: label },
  });
  userIds.push(user.id);
  return user;
}

async function makeBoard(ownerId: string) {
  const id = `test-${randomUUID()}`;
  const board = await db.board.create({
    data: { id, name: "Test board", ownerId, stateCipher: encryptJson(emptyBoardState()) },
  });
  boardIds.push(board.id);
  return board;
}

afterAll(async () => {
  await db.extensionToken.deleteMany({ where: { userId: { in: userIds } } });
  await db.board.deleteMany({ where: { id: { in: boardIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
});

describe("board sharing roles", () => {
  it("resolves owner, editor, viewer and rejects outsiders", async () => {
    const owner = await makeUser("owner");
    const viewer = await makeUser("viewer");
    const outsider = await makeUser("outsider");
    const board = await makeBoard(owner.id);
    const member = await db.boardMember.create({
      data: { boardId: board.id, userId: viewer.id, role: "viewer" },
    });

    expect((await getBoardAccess(board.id, owner.id)).role).toBe("owner");
    expect((await getBoardAccess(board.id, viewer.id)).role).toBe("viewer");

    await db.boardMember.update({ where: { id: member.id }, data: { role: "editor" } });
    expect((await getBoardAccess(board.id, viewer.id)).role).toBe("editor");

    await expect(getBoardAccess(board.id, outsider.id)).rejects.toMatchObject({ status: 403 });
    await expect(getBoardAccess("missing-board", owner.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("single-use extension tokens", () => {
  it("consumes a token once and appends a node to the scoped board", async () => {
    const owner = await makeUser("ext-owner");
    const board = await makeBoard(owner.id);
    const raw = `fx_${randomUUID()}`;
    await db.extensionToken.create({
      data: {
        tokenHash: hashExtensionToken(raw),
        userId: owner.id,
        boardId: board.id,
        scope: "board:write",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const result = await consumeExtensionToken(raw, {
      url: "https://example.com/saved",
      title: "Saved from the browser",
    });
    expect(result.boardId).toBe(board.id);
    const access = await getBoardAccess(board.id, owner.id);
    expect(access.state.nodes).toHaveLength(1);
    expect(access.state.nodes[0].cluster).toBe("extension");
    expect(access.state.nodes[0].tags).toEqual(["extension"]);

    await expect(
      consumeExtensionToken(raw, { url: "https://example.com/again", title: "Replay" }),
    ).rejects.toMatchObject({ status: 401, code: "token_used" });
  });

  it("rejects unknown, expired and under-scoped tokens", async () => {
    const owner = await makeUser("ext-owner-2");
    const board = await makeBoard(owner.id);

    await expect(consumeExtensionToken("fx_unknown", { url: "https://example.com", title: "x" })).rejects.toMatchObject({
      status: 401,
      code: "invalid_token",
    });

    const expired = `fx_${randomUUID()}`;
    await db.extensionToken.create({
      data: {
        tokenHash: hashExtensionToken(expired),
        userId: owner.id,
        boardId: board.id,
        scope: "board:write",
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    await expect(
      consumeExtensionToken(expired, { url: "https://example.com", title: "x" }),
    ).rejects.toMatchObject({ status: 401, code: "token_expired" });

    const readOnly = `fx_${randomUUID()}`;
    await db.extensionToken.create({
      data: {
        tokenHash: hashExtensionToken(readOnly),
        userId: owner.id,
        boardId: board.id,
        scope: "board:read",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(
      consumeExtensionToken(readOnly, { url: "https://example.com", title: "x" }),
    ).rejects.toMatchObject({ status: 403, code: "scope" });
  });

  it("stores only a hash of the token", async () => {
    const raw = `fx_${randomUUID()}`;
    expect(hashExtensionToken(raw)).toHaveLength(64);
    expect(hashExtensionToken(raw)).not.toContain(raw);
    expect(hashExtensionToken(raw)).toBe(hashExtensionToken(raw));
  });
});

describe("CSRF and origin checks", () => {
  const session = { csrfToken: "csrf-token-value" } as SessionInfo;
  const originalAppUrl = process.env.APP_URL;

  beforeAll(() => {
    process.env.APP_URL = "https://app.example";
  });

  afterAll(() => {
    process.env.APP_URL = originalAppUrl;
  });

  it("accepts a matching token and same-origin request", () => {
    const request = new Request("https://app.example/api/boards", {
      method: "POST",
      headers: { "x-csrf-token": "csrf-token-value", origin: "https://app.example" },
    });
    expect(() => requireCsrf(request, session)).not.toThrow();
  });

  it("rejects a missing or wrong token", () => {
    const request = new Request("https://app.example/api/boards", {
      method: "POST",
      headers: { "x-csrf-token": "wrong" },
    });
    expect(() => requireCsrf(request, session)).toThrowError(/CSRF/);
    try {
      requireCsrf(request, session);
    } catch (error) {
      expect(error).toMatchObject({ status: 403, code: "csrf_failed" });
    }
  });

  it("rejects cross-origin state changes", () => {
    const request = new Request("https://app.example/api/boards", {
      method: "POST",
      headers: { "x-csrf-token": "csrf-token-value", origin: "https://evil.example" },
    });
    try {
      requireCsrf(request, session);
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toMatchObject({ status: 403, code: "origin_failed" });
    }
  });
});

describe("request metadata", () => {
  it("parses the first forwarded IP and rejects nonsense", () => {
    expect(
      clientIp(new Request("https://app.example/", { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } })),
    ).toBe("203.0.113.7");
    expect(clientIp(new Request("https://app.example/", { headers: { "x-real-ip": "198.51.100.4" } }))).toBe(
      "198.51.100.4",
    );
    expect(clientIp(new Request("https://app.example/", { headers: { "x-forwarded-for": "not-an-ip" } }))).toBe(
      "0.0.0.0",
    );
  });

  it("disables demo auth in production even when enabled in the env", () => {
    const originalAllow = process.env.ALLOW_DEMO_AUTH;
    process.env.ALLOW_DEMO_AUTH = "true";
    expect(demoAuthEnabled()).toBe(true);
    const previousEnv = process.env.NODE_ENV;
    vi.stubEnv("NODE_ENV", "production");
    expect(demoAuthEnabled()).toBe(false);
    vi.stubEnv("NODE_ENV", previousEnv ?? "test");
    process.env.ALLOW_DEMO_AUTH = originalAllow;
  });
});
