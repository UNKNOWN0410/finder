import { describe, expect, it } from "vitest";
import { emptyBoardState, normalizeBoardState, MAX_BOARD_STATE_BYTES } from "@/lib/boards";

describe("board state validation", () => {
  it("clamps untrusted node fields", () => {
    const state = normalizeBoardState({
      nodes: [
        {
          id: "n1",
          sourceId: "S1",
          url: "https://example.com",
          title: "Node",
          lens: "info",
          trustScore: 500,
          publishedAt: "2026-01-01",
          x: -99_999,
          y: 99_999,
          cluster: "c",
          tags: Array.from({ length: 20 }, (_, index) => `tag-${index}`),
        },
        { id: "n2" },
      ],
      links: [
        { from: "n1", to: "n2", label: "related" },
        { from: "n1", to: "n1" },
        { from: "n1", to: "missing" },
      ],
      tags: Array.from({ length: 300 }, (_, index) => `t${index}`),
    });

    expect(state.version).toBe(1);
    expect(state.nodes).toHaveLength(2);
    expect(state.nodes[0].trustScore).toBe(100);
    expect(state.nodes[0].x).toBe(-10_000);
    expect(state.nodes[0].y).toBe(10_000);
    expect(state.nodes[0].tags).toHaveLength(12);
    expect(state.links).toEqual([{ from: "n1", to: "n2", label: "related" }]);
    expect(state.tags).toHaveLength(200);
    expect(Number.isNaN(Date.parse(state.updatedAt))).toBe(false);
  });

  it("rejects non-objects and arrays", () => {
    for (const value of [null, undefined, "state", 42, []]) {
      expect(() => normalizeBoardState(value)).toThrowError(/must be an object/i);
    }
  });

  it("caps node count and total size", () => {
    const nodes = Array.from({ length: 601 }, (_, index) => ({ id: `n${index}` }));
    expect(() => normalizeBoardState({ nodes })).toThrowError(/600 nodes/);

    const huge = { nodes: [], title: "x".repeat(MAX_BOARD_STATE_BYTES + 1) };
    expect(() => normalizeBoardState(huge)).toThrowError(/1.5 MB/);
  });

  it("creates empty states with a timestamp", () => {
    const state = emptyBoardState();
    expect(state).toMatchObject({ version: 1, nodes: [], links: [], tags: [] });
    expect(Number.isNaN(Date.parse(state.updatedAt))).toBe(false);
  });
});
