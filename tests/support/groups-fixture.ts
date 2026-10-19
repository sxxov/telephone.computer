import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import { createManualClock } from "./clock";
import { makeControlDb } from "./control-db-fixture";
import type { FakeUser } from "./fake-provider";
import { makeGroupProvisioning } from "./group-provisioning";

/** A seeded user as their sign-in provider knows them: signing in with its fake token reaches the seeded user. */
export function groupUser(email: string): FakeUser {
  return { provider: "google", subject: `subject:${email}`, email };
}

export async function seedGroupUsers(control: ControlDb, count: number) {
  const now = new Date().toISOString();
  const users = Array.from({ length: count }, (_, index) => ({
    userId: `group-user-${index}`,
    email: `group-user-${index}@example.test`,
  }));
  await control.withWriteRetry(
    () =>
      control.batch(
        users.flatMap((user) => [
          control.db.insertInto("user").values({
            id: user.userId,
            email: user.email,
            name: "Synthetic group member",
            emailVerified: 1,
            image: null,
            createdAt: now,
            updatedAt: now,
          }),
          control.db.insertInto("account").values({
            id: `google-${user.userId}`,
            accountId: groupUser(user.email).subject,
            providerId: "google",
            userId: user.userId,
            password: null,
            accessToken: null,
            refreshToken: null,
            idToken: null,
            accessTokenExpiresAt: null,
            refreshTokenExpiresAt: null,
            scope: null,
            createdAt: now,
            updatedAt: now,
          }),
          control.db.insertInto("tenants").values({
            user_id: user.userId,
            db_name: `local-${user.userId}`,
            db_host: null,
            schema_version: 1,
            state: "ready",
          }),
        ]),
      ),
    new AbortController().signal,
  );
  return users;
}

export async function seedGroupChats(
  control: ControlDb,
  tenantId: string,
  count: number,
) {
  const keys = Array.from({ length: count }, (_, index) =>
    index.toString(16).padStart(64, "0"),
  );
  await control.withWriteRetry(
    () =>
      control.batch(
        keys.map((chatKey, index) =>
          control.db.insertInto("chats").values({
            id: `${tenantId}-chat-${index}`,
            owner_tenant_id: tenantId,
            chat_key: chatKey,
            network: "whatsapp",
            account_id: `${tenantId}-account`,
            realm_id: null,
            conversation_id: `conversation-${index}`,
          }),
        ),
      ),
    new AbortController().signal,
  );
  return keys;
}

export async function seedGroupGrant(
  control: ControlDb,
  tenantId: string,
  id: string,
) {
  await control.withWriteRetry(
    () =>
      control.run(
        control.db.insertInto("pilot_grants").values({
          id,
          tenant_id: tenantId,
          issued_at: 1000,
          consumed_group_id: null,
        }),
      ),
    new AbortController().signal,
  );
}

export async function seedFutureGroupChat(
  control: ControlDb,
  ownerId: string,
  chatKey: string,
) {
  await control.withWriteRetry(
    () =>
      control.run(
        control.db.insertInto("chats").values({
          id: `future-${chatKey}`,
          owner_tenant_id: ownerId,
          chat_key: chatKey,
          network: "whatsapp",
          account_id: `${ownerId}-account`,
          realm_id: null,
          conversation_id: `future-${chatKey}`,
        }),
      ),
    new AbortController().signal,
  );
}

/** Short invite links, so a test crosses a link's expiry and its cap with a few steps of the clock. */
const TEST_INVITE_LINKS = { ttlMs: 10, maxUses: 2 };

export async function makeGroupsFixture(
  count = 3,
  maxQueuedJobs = 100,
  inviteLinks: r<typeof TEST_INVITE_LINKS> = TEST_INVITE_LINKS,
) {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const users = await seedGroupUsers(fixture.control, count);
    const clock = createManualClock(1000);
    const provisioning = makeGroupProvisioning(
      fixture.control,
      clock,
      fixture.logger,
      maxQueuedJobs,
    );
    const groups = createGroupQueries(
      fixture.control,
      clock,
      {
        invitationTtlMs: 10,
        inviteLinkTtlMs: inviteLinks.ttlMs,
        inviteLinkMaxUses: inviteLinks.maxUses,
        requiredSchemaVersion: 1,
      },
      provisioning.provisioning,
    );
    const signal = new AbortController().signal;
    return {
      ...fixture,
      jobs: provisioning.jobs,
      users,
      clock,
      groups,
      signal,
      createGroup: async (ownerIndex = 0) => {
        const owner = users[ownerIndex]!;
        await seedGroupGrant(
          fixture.control,
          owner.userId,
          `grant-${owner.userId}`,
        );
        const result = await groups.create(
          owner.userId,
          { operationId: "create-group", name: "Synthetic paid group" },
          signal,
        );
        if (result.kind !== "created")
          throw new Error("Group fixture creation failed");
        return result;
      },
      join: async (
        groupId: string,
        userIndex: number,
        role: "member" | "admin" = "member",
      ) => {
        const user = users[userIndex]!;
        const invitation = await groups.invite(
          users[0]!.userId,
          groupId,
          { emails: [user.email], role },
          signal,
        );
        if (invitation.kind !== "invited")
          throw new Error("Group fixture invitation failed");
        return groups.acceptInvitation(
          user.userId,
          { email: user.email, emailVerified: true },
          invitation.invitations[0]!.invitationId,
          signal,
        );
      },
    };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}

export async function seedGroupCache(
  control: ControlDb,
  input: r<{
    id: string;
    groupId: string;
    ownerTenantId: string;
    chatKey: string;
    accessEpoch: number;
  }>,
) {
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db.insertInto("suggestion_cache").values({
          id: input.id,
          group_id: input.groupId,
          target_key: input.id,
          model_rev: "test-model",
          prompt_rev: "test-prompt",
          access_epoch: input.accessEpoch,
          options: "[]",
          coverage: "{}",
          created_at: 1000,
          generation: "test-generation",
        }),
        control.db.insertInto("suggestion_dependencies").values({
          suggestion_id: input.id,
          owner_tenant_id: input.ownerTenantId,
          chat_key: input.chatKey,
          memory_id: `memory-${input.id}`,
        }),
      ]),
    new AbortController().signal,
  );
}
