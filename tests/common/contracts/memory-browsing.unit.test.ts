import { ListReplyableResult } from "@common/contracts/http/groups";
import {
  GroupMemoriesResult,
  OwnerMemoriesResult,
  SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import {
  MemoryByIdResult,
  MemorySearchResult,
} from "@common/contracts/http/memory-search";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

// The browsing and listing answers the app reads keep each known kind and
// read a kind a newer server adds as `unsupported` (AP-11), so the browser
// can say so instead of failing.

test("memory browsing and the replyable listing keep known kinds and read newer ones as unsupported", () => {
  const known = [
    [OwnerMemoriesResult, ["tenant_unavailable", "unauthenticated"]],
    [
      MemorySearchResult,
      ["tenant_unavailable", "search_unavailable", "unauthenticated"],
    ],
    [MemoryByIdResult, ["not_found", "tenant_unavailable", "unauthenticated"]],
    [
      SharedAssignmentsResult,
      ["not_authorized", "access_changed", "unauthenticated"],
    ],
    [
      GroupMemoriesResult,
      [
        "not_authorized",
        "not_found",
        "access_changed",
        "tenant_unavailable",
        "unauthenticated",
      ],
    ],
    [ListReplyableResult, ["not_authorized", "access_changed"]],
  ] as const;
  for (const [schema, kinds] of known) {
    for (const kind of kinds)
      expect(parseResponse(schema, { kind })).toEqual({ kind });
    expect(parseResponse(schema, { kind: "archived", since: 1 })).toEqual({
      kind: "unsupported",
    });
  }
});

test("a memory search OpenAI refused for its spend limit reads as the shared llm_budget_reached refusal (C143)", () => {
  const refused = {
    kind: "llm_budget_reached",
    resetsAt: "2026-11-01T00:00:30.000Z",
  } as const;
  expect(parseResponse(MemorySearchResult, refused)).toEqual(refused);
});
