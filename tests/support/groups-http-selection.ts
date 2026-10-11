import {
  AssignmentChangeResult,
  InvalidGroupRequest,
  ReadSelectionResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { MAX_OPAQUE_ID_LENGTH } from "@common/contracts/source";
import type { ControlDb } from "@server/common/control-db/client";
import { type } from "arktype";
import { expect } from "bun:test";
import type { createAuthRequest } from "./auth-harness-process";
import { seedFutureGroupChat } from "./groups-fixture";

async function exerciseSelectionPagination(
  request: r<ReturnType<typeof createAuthRequest>>,
  base: string,
) {
  const page = parseResponse(
    ReadSelectionResult,
    await (await request(`${base}?limit=5`)).json(),
  );
  if (page instanceof type.errors || page.kind !== "selection")
    throw new Error("Invalid paginated selection");
  expect(page.mode).toBe("all");
  expect(page.items).toHaveLength(5);
  expect(page.next === null).toBe(false);
  const next = parseResponse(
    ReadSelectionResult,
    await (
      await request(
        `${base}?after=${page.next}&expectedAccessEpoch=${page.accessEpoch}&limit=100`,
      )
    ).json(),
  );
  expect(
    !(next instanceof type.errors) &&
      next.kind === "selection" &&
      next.items.length === 15,
  ).toBe(true);
}

export async function exerciseSelectAll(
  request: r<ReturnType<typeof createAuthRequest>>,
  control: ControlDb,
  groupId: string,
  ownerId: string,
) {
  const base = `/v2/groups/${groupId}/selection`;
  const initial = parseResponse(
    ReadSelectionResult,
    await (await request(base)).json(),
  );
  if (initial instanceof type.errors || initial.kind !== "selection")
    throw new Error("Invalid selection before changing mode");
  const response = await request(
    base,
    { mode: "all", expectedAccessEpoch: initial.accessEpoch },
    "PATCH",
  );
  expect(response.status).toBe(200);
  const changed = parseResponse(AssignmentChangeResult, await response.json());
  if (changed instanceof type.errors || changed.kind !== "changed")
    throw new Error("Select All was not acknowledged");
  await exerciseSelectionPagination(request, base);
  const futureKey = "f".repeat(64);
  await seedFutureGroupChat(control, ownerId, futureKey);
  const future = parseResponse(
    ReadSelectionResult,
    await (await request(`${base}?limit=100`)).json(),
  );
  expect(
    !(future instanceof type.errors) &&
      future.kind === "selection" &&
      future.items.some((item) => item.chatKey === futureKey),
  ).toBe(true);
  return initial.accessEpoch;
}

export async function exerciseExplicitSelection(
  request: r<ReturnType<typeof createAuthRequest>>,
  control: ControlDb,
  groupId: string,
  ownerId: string,
  firstChat: string,
  originalEpoch: number,
) {
  const base = `/v2/groups/${groupId}/selection`;
  const futureKey = "f".repeat(64);
  const deselected = await request(
    `/v2/groups/${groupId}/assignments/${firstChat}`,
    {},
    "DELETE",
  );
  expect(deselected.status).toBe(200);
  const explicit = parseResponse(
    ReadSelectionResult,
    await (await request(`${base}?limit=100`)).json(),
  );
  if (explicit instanceof type.errors || explicit.kind !== "selection")
    throw new Error("Invalid selection after deselection");
  expect(explicit.mode).toBe("explicit");
  expect(explicit.items.some((item) => item.chatKey === firstChat)).toBe(false);
  expect(explicit.items.some((item) => item.chatKey === futureKey)).toBe(true);
  const laterKey = "e".repeat(64);
  await seedFutureGroupChat(control, ownerId, laterKey);
  const later = parseResponse(
    ReadSelectionResult,
    await (await request(`${base}?limit=100`)).json(),
  );
  expect(
    !(later instanceof type.errors) &&
      later.kind === "selection" &&
      !later.items.some((item) => item.chatKey === laterKey),
  ).toBe(true);
  expect(
    (
      await request(
        base,
        { mode: "all", expectedAccessEpoch: originalEpoch },
        "PATCH",
      )
    ).status,
  ).toBe(409);
}

export async function exerciseGroupBoundaries(
  request: r<ReturnType<typeof createAuthRequest>>,
  groupId: string,
  lines: readonly string[],
) {
  const base = `/v2/groups/${groupId}/selection`;
  for (const query of [
    "?limit=1&limit=2",
    "?unknown=1",
    `?after=${"a".repeat(64)}`,
  ]) {
    const response = await request(`${base}${query}`);
    expect(response.status).toBe(400);
    const invalid = parseResponse(InvalidGroupRequest, await response.json());
    expect(
      !(invalid instanceof type.errors) && invalid.kind === "invalid_request",
    ).toBe(true);
  }
  expect(
    (
      await request(
        base,
        { mode: "all", expectedAccessEpoch: 0, extra: true },
        "PATCH",
      )
    ).status,
  ).toBe(400);
  const deniedId = "caller group@denied";
  const denied = await request(
    `/v2/groups/${encodeURIComponent(deniedId)}/selection`,
  );
  expect(denied.status).toBe(403);
  const deniedResult = parseResponse(ReadSelectionResult, await denied.json());
  expect(
    !(deniedResult instanceof type.errors) &&
      deniedResult.kind === "not_authorized",
  ).toBe(true);
  const validLongId = "x".repeat(129);
  expect((await request(`/v2/groups/${validLongId}/selection`)).status).toBe(
    403,
  );
  const malformedId = "x".repeat(MAX_OPAQUE_ID_LENGTH + 1);
  const malformed = await request(`/v2/groups/${malformedId}/selection`);
  expect(malformed.status).toBe(400);
  const invalid = parseResponse(InvalidGroupRequest, await malformed.json());
  expect(
    !(invalid instanceof type.errors) && invalid.kind === "invalid_request",
  ).toBe(true);
  expect(
    lines.some(
      (line) =>
        line.includes(deniedId) ||
        line.includes(encodeURIComponent(deniedId)) ||
        line.includes(validLongId),
    ),
  ).toBe(false);
}
