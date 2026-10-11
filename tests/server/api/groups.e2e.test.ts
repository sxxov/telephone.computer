import {
  ListGroupsResult,
  ReadSelectionResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { Me } from "@common/contracts/http/me";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { createFiftyMemberGroup } from "../../support/groups-api";
import { GROUP_PASSWORD, seedGroupCache } from "../../support/groups-fixture";
import { runGroupCallers } from "../../support/groups-process";
import {
  exerciseGroupMembership,
  exerciseGroupRoles,
  exercisePaidGroupCreation,
} from "../../support/groups-http-members";
import {
  exerciseExplicitSelection,
  exerciseGroupBoundaries,
  exerciseSelectAll,
} from "../../support/groups-http-selection";

test("a fifty-member paid group orders two hundred concurrent HTTP assignment writes by committed revisions", async () => {
  const api = await createFiftyMemberGroup();
  try {
    expect(api.created.status).toBe("provisioning");
    expect(api.created.accessEpoch).toBe(2);
    expect(api.joined).toHaveLength(49);
    const groupId = api.created.groupId;
    const group = await api.control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    expect(group.access_epoch).toBe(51);
    expect(
      await api.control.db
        .selectFrom("group_members")
        .select("tenant_id")
        .where("group_id", "=", groupId)
        .execute(),
    ).toHaveLength(50);
    const listResponse = await api.requests[49]!("/v2/groups");
    const listed = parseResponse(ListGroupsResult, await listResponse.json());
    expect(listed instanceof type.errors).toBe(false);
    if (listed instanceof type.errors || listed.kind !== "listed")
      throw new Error("Invalid group list");
    if (!listed.items.some((item) => item.groupId === groupId)) {
      const membership = await api.control.db
        .selectFrom("group_members")
        .select("tenant_id")
        .where("group_id", "=", groupId)
        .where("tenant_id", "=", api.users[49]!.userId)
        .execute();
      const identity = await api.requests[49]!("/v2/me");
      const actor = parseResponse(Me, await identity.json());
      const actorMatches =
        !(actor instanceof type.errors) &&
        !("kind" in actor) &&
        actor.userId === api.users[49]!.userId;
      throw new Error(
        `Group list mismatch: status=${listResponse.status}, items=${listed.items.length}, membership=${membership.length}, actorMatches=${actorMatches}`,
      );
    }
    expect(listed.items.some((item) => item.groupId === groupId)).toBe(true);
    await Promise.all(
      api.chats.map((chatKey, index) =>
        seedGroupCache(api.control, {
          id: `affected-${index}`,
          groupId,
          ownerTenantId: api.users[0]!.userId,
          chatKey,
          accessEpoch: 51,
        }),
      ),
    );
    await seedGroupCache(api.control, {
      id: "unrelated-owner",
      groupId,
      ownerTenantId: api.users[1]!.userId,
      chatKey: api.chats[0]!,
      accessEpoch: 51,
    });
    const accepted = await runGroupCallers(
      {
        origin: api.origin,
        email: api.users[0]!.email,
        password: GROUP_PASSWORD,
        groupId,
        chats: api.chats,
      },
      api.lines,
    );
    expect(accepted.results).toHaveLength(200);
    const finalWrites = new Map<
      string,
      { assigned: boolean; accessEpoch: number }
    >();
    for (const result of accepted.results) {
      const prior = finalWrites.get(result.chatKey);
      if (prior === undefined || result.accessEpoch > prior.accessEpoch)
        finalWrites.set(result.chatKey, result);
      else if (result.accessEpoch === prior.accessEpoch)
        expect(result.assigned).toBe(prior.assigned);
    }
    const response = await api.requests[0]!(
      `/v2/groups/${groupId}/selection?limit=100`,
    );
    const selection = parseResponse(ReadSelectionResult, await response.json());
    expect(response.status).toBe(200);
    if (selection instanceof type.errors || selection.kind !== "selection")
      throw new Error("Invalid final selection");
    expect(selection.next).toBeNull();
    const selected = new Set(selection.items.map((item) => item.chatKey));
    for (const [chatKey, write] of finalWrites)
      expect(selected.has(chatKey)).toBe(write.assigned);
    const stale = await api.control.db
      .selectFrom("suggestion_cache")
      .innerJoin(
        "suggestion_dependencies",
        "suggestion_dependencies.suggestion_id",
        "suggestion_cache.id",
      )
      .select("suggestion_cache.id")
      .where("group_id", "=", groupId)
      .where("owner_tenant_id", "=", api.users[0]!.userId)
      .where(
        "chat_key",
        "in",
        Array.from(finalWrites)
          .filter(([, write]) => !write.assigned)
          .map(([key]) => key),
      )
      .execute();
    expect(stale).toHaveLength(0);
    expect(
      await api.control.db
        .selectFrom("suggestion_cache")
        .select("id")
        .where("id", "=", "unrelated-owner")
        .execute(),
    ).toHaveLength(1);
    expect(Number.isFinite(accepted.durationMs)).toBe(true);
    createLogger({ service: "test", strict: true }).info(
      "db.contention_completed",
      {
        count: accepted.results.length,
        durationMs: accepted.durationMs,
      },
    );
    await exercisePaidGroupCreation(api.requests, groupId);
    await exerciseGroupRoles(
      api.requests,
      api.users,
      groupId,
      selection.accessEpoch,
    );
    await exerciseGroupMembership(
      api.requests,
      api.users,
      groupId,
      selection.accessEpoch + 1,
    );
    const membershipEpoch = await api.control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    expect(membershipEpoch.access_epoch).toBe(selection.accessEpoch + 3);
    const originalEpoch = await exerciseSelectAll(
      api.requests[0]!,
      api.control,
      groupId,
      api.users[0]!.userId,
    );
    await exerciseExplicitSelection(
      api.requests[0]!,
      api.control,
      groupId,
      api.users[0]!.userId,
      api.chats[0]!,
      originalEpoch,
    );
    await exerciseGroupBoundaries(api.requests[0]!, groupId, api.lines);
    expect(
      api.lines.some(
        (line) =>
          line.includes(GROUP_PASSWORD) ||
          api.users.some((user) => line.includes(user.email)),
      ),
    ).toBe(false);
  } finally {
    await api.cleanup();
  }
});
