import {
  ClearChatMemoriesRequest,
  ClearChatMemoriesResult,
  ClearMemoriesStatusResult,
  DeleteMemoryResult,
  MemoriesBySourcesRequest,
  MemoriesBySourcesResult,
} from "@common/contracts/http/memory-actions";
import {
  MAX_MEMORIES_BY_SOURCES_REFS,
  MEMORIES_PER_SOURCE_MAX,
} from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";

// The memory actions' requests are strict and bounded, and their answers keep each known kind and
// read a kind a newer server adds as `unsupported` (AP-11).

const CHAT = "c".repeat(64);

test("a by-sources request names a chat and 1 to 100 distinct messages, and nothing else", () => {
  const ids = (count: number) =>
    Array.from({ length: count }, (_, index) => `message-${index}`);
  for (const count of [1, 2, MAX_MEMORIES_BY_SOURCES_REFS])
    expect(
      MemoriesBySourcesRequest({ chatKey: CHAT, sourceMessageIds: ids(count) }),
    ).not.toBeInstanceOf(type.errors);
  for (const bad of [
    { chatKey: CHAT, sourceMessageIds: [] },
    { chatKey: CHAT, sourceMessageIds: ids(MAX_MEMORIES_BY_SOURCES_REFS + 1) },
    { chatKey: CHAT, sourceMessageIds: ["same", "same"] },
    { chatKey: "short", sourceMessageIds: ["a"] },
    { chatKey: CHAT, sourceMessageIds: ["a"], extra: true },
    { sourceMessageIds: ["a"] },
    { chatKey: CHAT },
  ])
    expect(MemoriesBySourcesRequest(bad)).toBeInstanceOf(type.errors);
});

test("a clear request names only a chat", () => {
  expect(ClearChatMemoriesRequest({ chatKey: CHAT })).toEqual({
    chatKey: CHAT,
  });
  for (const bad of [{}, { chatKey: "x" }, { chatKey: CHAT, memoryId: "m" }])
    expect(ClearChatMemoriesRequest(bad)).toBeInstanceOf(type.errors);
});

test("a by-sources answer lists at most the memories it names, each with text, owner and Space, and its coverage", () => {
  const memory = (index: number) => ({
    id: `memory-${index}`,
    text: `Memory ${index}`,
    owner:
      index === 0
        ? { kind: "own" as const }
        : { kind: "member" as const, tenantId: "user-2", name: "Mei" },
    space: index === 0 ? null : { id: "space-1", name: "Family" },
  });
  const answer = {
    kind: "sources" as const,
    items: [
      {
        sourceMessageId: "m-1",
        count: 25,
        memories: Array.from({ length: MEMORIES_PER_SOURCE_MAX }, (_, index) =>
          memory(index),
        ),
      },
    ],
    coverage: { sharedMembers: 3, sharedMembersRead: 2, truncated: false },
  };
  expect(parseResponse(MemoriesBySourcesResult, answer)).toEqual(answer);
  // More memories than the limit, a memory without its owner, an owner without a name, or coverage
  // missing a field, is not an answer the app reads.
  for (const bad of [
    {
      ...answer,
      items: [
        {
          ...answer.items[0]!,
          memories: [
            ...answer.items[0]!.memories,
            memory(MEMORIES_PER_SOURCE_MAX),
          ],
        },
      ],
    },
    {
      ...answer,
      items: [
        {
          ...answer.items[0]!,
          memories: [{ id: "memory-0", text: "Memory 0", space: null }],
        },
      ],
    },
    {
      ...answer,
      items: [
        {
          ...answer.items[0]!,
          memories: [
            {
              ...memory(1),
              owner: { kind: "member", tenantId: "user-2", name: "" },
            },
          ],
        },
      ],
    },
    { ...answer, coverage: { sharedMembers: 3 } },
  ])
    expect(parseResponse(MemoriesBySourcesResult, bad)).toBeInstanceOf(
      type.errors,
    );
});

test("the answers keep their known kinds and read newer ones as unsupported", () => {
  const known = [
    [MemoriesBySourcesResult, [{ kind: "tenant_unavailable" }]],
    [DeleteMemoryResult, [{ kind: "deleted" }, { kind: "not_found" }]],
    [
      ClearChatMemoriesResult,
      [
        { kind: "started", jobId: "job-1" },
        { kind: "existing", jobId: "job-1" },
        { kind: "not_found" },
        { kind: "capacity_exhausted" },
        { kind: "tenant_unavailable" },
      ],
    ],
    [
      ClearMemoriesStatusResult,
      [
        { kind: "status", state: "pending", clearedCount: 0 },
        { kind: "status", state: "done", clearedCount: 1200 },
        { kind: "status", state: "failed", clearedCount: 500 },
        { kind: "not_found" },
      ],
    ],
  ] as const;
  for (const [schema, answers] of known) {
    for (const answer of answers)
      expect(parseResponse(schema, answer)).toEqual(answer);
    expect(parseResponse(schema, { kind: "archived", since: 1 })).toEqual({
      kind: "unsupported",
    });
    expect(parseResponse(schema, { kind: "unauthenticated" })).toEqual({
      kind: "unauthenticated",
    });
  }
  // A status never reports a negative or fractional count.
  for (const clearedCount of [-1, 1.5])
    expect(
      parseResponse(ClearMemoriesStatusResult, {
        kind: "status",
        state: "pending",
        clearedCount,
      }),
    ).toBeInstanceOf(type.errors);
});
