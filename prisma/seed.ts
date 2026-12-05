/**
 * Development seed: a demo account, a shared board and an encrypted collection.
 * Idempotent — safe to re-run. Never run against production data.
 *
 *   npm run db:seed
 */
import fs from "node:fs";
import path from "node:path";

// tsx does not read Next.js .env files; Prisma needs DATABASE_URL before import.
function loadEnv(): void {
  const file = path.join(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    const value = rawValue.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    process.env[key] = value;
  }
}

loadEnv();

async function main(): Promise<void> {
  const { db } = await import("../src/lib/db");
  const { encryptJson } = await import("../src/lib/crypto");
  const { emptyBoardState, normalizeBoardState, writeBoardState } = await import("../src/lib/boards");
  const { applyAuditTriggers } = await import("../src/lib/audit-triggers");

  await applyAuditTriggers(db);

  const owner = await db.user.upsert({
    where: { email: "demo@finder.local" },
    create: { email: "demo@finder.local", name: "Demo Researcher" },
    update: { name: "Demo Researcher" },
  });
  const collaborator = await db.user.upsert({
    where: { email: "reviewer@finder.local" },
    create: { email: "reviewer@finder.local", name: "Demo Reviewer" },
    update: {},
  });

  const demoBoardId = "demo-board";
  const existingBoard = await db.board.findUnique({ where: { id: demoBoardId } });
  if (!existingBoard) {
    await db.board.create({
      data: {
        id: demoBoardId,
        name: "Demo: AI risk sources",
        ownerId: owner.id,
        stateCipher: encryptJson(emptyBoardState()),
      },
    });
  }
  await db.boardMember.upsert({
    where: { boardId_userId: { boardId: demoBoardId, userId: collaborator.id } },
    create: { boardId: demoBoardId, userId: collaborator.id, role: "editor" },
    update: { role: "editor" },
  });

  const board = await db.board.findUnique({ where: { id: demoBoardId } });
  const state = await (async () => {
    const { decryptJson } = await import("../src/lib/crypto");
    try {
      return decryptJson<ReturnType<typeof emptyBoardState>>(board?.stateCipher ?? "");
    } catch {
      return emptyBoardState();
    }
  })();
  if (board && state.nodes.length === 0) {
    const seeded = normalizeBoardState({
      ...state,
      nodes: [
        {
          id: "n-nist",
          sourceId: "seed-nist",
          url: "https://www.nist.gov/itl/ai-risk-management-framework",
          title: "NIST AI Risk Management Framework",
          lens: "info",
          trustScore: 92,
          publishedAt: "2023-01-26T00:00:00.000Z",
          x: 0,
          y: 0,
          cluster: "governance",
          tags: ["nist", "governance"],
        },
        {
          id: "n-owasp",
          sourceId: "seed-owasp",
          url: "https://owasp.org/www-project-top-10-for-large-language-model-applications/",
          title: "OWASP Top 10 for Large Language Model Applications",
          lens: "documents",
          trustScore: 90,
          publishedAt: null,
          x: 180,
          y: 0,
          cluster: "governance",
          tags: ["owasp", "llm"],
        },
        {
          id: "n-mdn-csp",
          sourceId: "seed-mdn",
          url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
          title: "MDN: Content Security Policy (CSP)",
          lens: "coding",
          trustScore: 88,
          publishedAt: null,
          x: 0,
          y: 160,
          cluster: "implementation",
          tags: ["csp", "web"],
        },
      ],
      links: [
        { from: "n-nist", to: "n-owasp", label: "shared risk vocabulary" },
        { from: "n-owasp", to: "n-mdn-csp", label: "mitigation reference" },
      ],
      tags: ["governance", "llm", "csp"],
    });
    await writeBoardState(demoBoardId, seeded);
  }

  const collection = await db.collection.findFirst({ where: { userId: owner.id } });
  if (!collection) {
    await db.collection.create({
      data: {
        userId: owner.id,
        nameCipher: encryptJson("Demo collection"),
        items: {
          create: [
            {
              url: "https://www.nist.gov/itl/ai-risk-management-framework",
              title: "NIST AI Risk Management Framework",
              lens: "info",
              trustScore: 92,
              payloadCipher: encryptJson({ note: "Seeded example. Replace freely.", tags: ["nist"] }),
            },
            {
              url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
              title: "MDN: Content Security Policy (CSP)",
              lens: "coding",
              trustScore: 88,
              payloadCipher: encryptJson({ note: "Seeded example. Replace freely.", tags: ["web"] }),
            },
          ],
        },
      },
    });
  }

  await db.auditEvent.create({
    data: {
      userId: owner.id,
      type: "auth.login",
      detail: "Seed data created",
    },
  });

  console.log(`Seeded demo user ${owner.email} (${owner.id})`);
  console.log(`Board /board/${demoBoardId}, editor ${collaborator.email}`);
  console.log("Sign in with demo@finder.local while ALLOW_DEMO_AUTH=true.");
  await db.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
});
