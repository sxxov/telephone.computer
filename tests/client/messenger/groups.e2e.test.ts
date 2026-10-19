import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  createApiClient,
  type ApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import {
  createSessionCookies,
  type SessionCookies,
} from "../../../packages/client/messenger/src/auth/session";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { PendingGroupCreation } from "../../../packages/client/messenger/src/features/groups/creation";
import {
  readMembers,
  type MembersPage,
} from "../../../packages/client/messenger/src/features/groups/members";
import {
  membersQuery,
  selectionQuery,
} from "../../../packages/client/messenger/src/features/groups/queries";
import { changeRegisteredSelection } from "../../../packages/client/messenger/src/features/groups/registration";
import {
  inviteMessage,
  newInviteToken,
} from "../../../packages/client/messenger/src/features/groups/invite-link";
import {
  acceptInvitation,
  declineInvitation,
  inviteEmails,
  readReceivedInvitations,
  readSpaceInvitationsPage,
} from "../../../packages/client/messenger/src/features/groups/invitations";
import {
  changeSelection,
  createInviteLink,
  joinSpace,
  leaveGroup,
  readGroupsPage,
  readInviteLinksPage,
  readMembersPage,
  readSelectionPage,
  removeMember,
  requestGroup,
  revokeInvitation,
  revokeInviteLink,
  setGroupIcon,
  setMemberRole,
} from "../../../packages/client/messenger/src/features/groups/requests";
import {
  replyableQuery,
  replyableTargets,
  timelineRange,
  type ReplyablePage,
} from "../../../packages/client/messenger/src/features/conversation/replyable";
import {
  liveCreationSteps,
  resumeSpaceCreation,
  startSpaceCreation,
  type CreationRun,
} from "../../../packages/client/messenger/src/features/groups/space-creation";
import {
  chatsToRegister,
  readSelection,
  selectAll,
  stopFutureChats,
  toggleChat,
  type Selection,
  type SelectionPage,
} from "../../../packages/client/messenger/src/features/groups/selection";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import {
  advanceChatProgress,
  flagReplyableTargets,
} from "@server/common/control-db/queries/replyable-targets";
import { spawnAuthApi } from "../../support/auth-harness-process";
import { createAuthHttpClient } from "../../support/auth-http-client";
import { signInBody } from "../../support/fake-provider";
import {
  groupUser,
  seedFutureGroupChat,
  seedGroupChats,
  seedGroupGrant,
  seedGroupUsers,
} from "../../support/groups-fixture";
import { makeTempDir } from "../../support/tmp";
import { queryHarness, until, idle, readAll } from "./query.support";
import { registerPhone } from "./register-phone.support";
import { fileSqliteDriver } from "./sqlite-driver";

let api: Awaited<ReturnType<typeof spawnAuthApi>>;
let http: ReturnType<typeof createAuthHttpClient>;
let users: Awaited<ReturnType<typeof seedGroupUsers>>;
const harness = queryHarness();
const cleanups: (() => Promise<void>)[] = [];

beforeAll(async () => {
  api = await spawnAuthApi();
  const ca = await Bun.file(
    fileURLToPath(
      new URL("../../support/auth-tls/ca-cert.pem", import.meta.url),
    ),
  ).text();
  http = createAuthHttpClient(ca);
  users = await seedGroupUsers(api.control, 12);
});

afterEach(async () => {
  harness.reset();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

afterAll(async () => {
  http.close();
  await api.cleanup();
});

// The app's API client, over HTTPS to the real API in its own process.
const httpsFetch: ApiFetch = (url, init) =>
  http.request(new URL(url), {
    method: init.method,
    headers: { ...init.headers },
    ...(init.body === undefined ? {} : { body: init.body }),
  });

function appClient(cookies: SessionCookies, fetch: ApiFetch): ApiClient {
  return createApiClient({
    origin: api.origin,
    appVersion: "1.2.3",
    fetch,
    cookies,
    onEvent: () => undefined,
  });
}

/** Signs a seeded user in through the app's own client. */
let phones = 0;

async function signIn(index: number) {
  const memory = new Map<string, string>();
  const cookies = createSessionCookies(
    {
      getItemAsync: async (key: string) => memory.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => {
        memory.set(key, value);
      },
      deleteItemAsync: async (key: string) => {
        memory.delete(key);
      },
    },
    api.origin,
    Date.now,
  );
  const client = appClient(cookies, httpsFetch);
  const user = users[index]!;
  const result = await client.call(
    routes.signInSocial,
    await signInBody(groupUser(user.email)),
  );
  expect(result).toMatchObject({ kind: "response", status: 200 });
  // The sync service registers the phone right after sign-in; this client does not.
  phones += 1;
  const phone = await registerPhone(
    client,
    `groups-e2e-phone-${String(phones)}`,
  );
  expect(phone.kind).toBe("registered");
  return { client, cookies, user };
}

/** The app's local database in a temporary directory, reopened at will. */
async function localDatabase() {
  const directory = await makeTempDir("groups-e2e-");
  let opened: SqliteConnection[] = [];
  cleanups.push(async () => {
    for (const db of opened) await db.closeAsync();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    open: async () => {
      const db = await openLocalDatabase(fileSqliteDriver(directory));
      opened.push(db);
      return db;
    },
    close: async (db: SqliteConnection) => {
      opened = opened.filter((item: SqliteConnection) => item !== db);
      await db.closeAsync();
    },
  };
}

async function newGroup(index: number, name: string) {
  const session = await signIn(index);
  await seedGroupGrant(api.control, session.user.userId, `grant-${name}`);
  // A Space with no chats: the tests seed and select what they need.
  const created = await requestGroup(session.client, {
    operationId: crypto.randomUUID(),
    name,
  });
  if (created.kind !== "created") throw new Error(`Group ${created.kind}`);
  return { ...session, groupId: created.groupId };
}

/** Reads every page of a selection, as the group screen does. */
async function selection(
  client: ApiClient,
  groupId: string,
): Promise<Selection> {
  const pages: SelectionPage[] = [];
  let next: { after: string; accessEpoch: number } | null = null;
  do {
    const page = await readSelectionPage(client, groupId, next);
    pages.push(page);
    next =
      page.kind === "selection" && page.next !== null
        ? { after: page.next, accessEpoch: page.accessEpoch }
        : null;
  } while (next !== null);
  const read = readSelection(pages);
  if (read.kind !== "ready") throw new Error(`Selection is ${read.kind}`);
  return read.selection;
}

/** The creation's run over a local database, for this client and the chats' phone. */
function creationRun(
  db: SqliteConnection,
  client: ApiClient,
  owner: string,
  settled: () => void = () => undefined,
): CreationRun {
  return {
    store: new PendingGroupCreation(db, () => crypto.randomUUID()),
    scope: { origin: api.origin, ownerId: owner },
    steps: liveCreationSteps({
      client,
      settled,
    }),
  };
}

const budget = () => AbortSignal.timeout(30_000);

/** The owner invites the member's sign-in address, and the member accepts the invite their app lists (C137). */
async function inviteAndAccept(
  owner: r<{ client: ApiClient; groupId: string }>,
  member: r<{ client: ApiClient; user: { email: string } }>,
) {
  const invited = await inviteEmails(owner.client, owner.groupId, [
    member.user.email,
  ]);
  if (invited.kind !== "invited") throw new Error("Expected an invitation");
  const waiting = await readReceivedInvitations(member.client);
  const mine = waiting.find((item) => item.groupId === owner.groupId);
  if (mine === undefined) throw new Error("Expected the invite in the app");
  return (await acceptInvitation(member.client, mine.invitationId)).kind;
}

test("a Space is made once, with its chats, when the create answer is lost and the app restarts", async () => {
  const session = await signIn(0);
  await seedGroupGrant(api.control, session.user.userId, "grant-restart");
  const owner = session.user.userId;
  const local = await localDatabase();
  const first = await local.open();
  // The create request reaches the API; its answer never reaches the app, which then dies.
  const lossy = appClient(session.cookies, async (url, init) => {
    const response = await httpsFetch(url, init);
    if (init.method !== "POST" || !url.endsWith("/v2/groups")) return response;
    await response.arrayBuffer();
    throw new TypeError("Network request failed");
  });
  const request = {
    name: "Family",
    all: false,
    chats: phoneChats.slice(0, 2),
    icon: null,
    emails: [],
    linkToken: null,
    created: null,
  };
  await expect(
    startSpaceCreation(
      creationRun(first, lossy, owner),
      request,
      () => undefined,
      budget(),
    ),
  ).rejects.toThrow("Network request failed");
  await local.close(first);

  // The Space and its chats are already on the server, in the request that made it.
  const made = await api.control.db
    .selectFrom("groups")
    .select(["id", "name"])
    .where("owner_tenant_id", "=", owner)
    .execute();
  expect(made).toHaveLength(1);

  const reopened = await local.open();
  const resumed = await resumeSpaceCreation(
    creationRun(reopened, session.client, owner),
    () => undefined,
    budget(),
  );
  expect(resumed).toMatchObject({ kind: "created", groupId: made[0]!.id });
  expect(
    await new PendingGroupCreation(reopened, () => "x").read({
      origin: api.origin,
      ownerId: owner,
    }),
  ).toBeNull();
  expect(
    await api.control.db
      .selectFrom("groups")
      .select(["id", "name"])
      .where("owner_tenant_id", "=", owner)
      .execute(),
  ).toEqual([{ id: made[0]!.id, name: "Family" }]);
  const current = await selection(session.client, made[0]!.id);
  expect(current.mode).toBe("explicit");
  expect([...current.keys].sort()).toEqual(
    phoneChats
      .slice(0, 2)
      .map((chat) => chat.chatKey)
      .sort(),
  );
  const listed = await readGroupsPage(session.client, null);
  expect(listed.items).toEqual([
    {
      groupId: made[0]!.id,
      name: "Family",
      status: "active",
      role: "owner",
      accessEpoch: expect.any(Number),
      icon: null,
      overSeats: 0,
      // The Space's entitlement terms name its plan (DR-13: a pilot grant's plan row names it).
      plan: expect.any(String),
    },
  ]);
});

test("Select All takes future chats; deselecting keeps the rest as a list (C44, C55)", async () => {
  const owner = await newGroup(1, "Selection");
  const chats = await seedGroupChats(api.control, owner.user.userId, 3);
  const [k0, k1, k2] = [chats[0]!, chats[1]!, chats[2]!];
  let current = await selection(owner.client, owner.groupId);
  expect(current).toMatchObject({ mode: "explicit", complete: true });
  expect(current.keys.size).toBe(0);

  expect(
    await changeSelection(owner.client, owner.groupId, selectAll(current)!),
  ).toBe("changed");
  const future = "f".repeat(64);
  await seedFutureGroupChat(api.control, owner.user.userId, future);
  current = await selection(owner.client, owner.groupId);
  expect(current.mode).toBe("all");
  expect([...current.keys].sort()).toEqual([k0, k1, k2, future].sort());

  expect(
    await changeSelection(owner.client, owner.groupId, toggleChat(current, k1)),
  ).toBe("changed");
  const later = "e".repeat(64);
  await seedFutureGroupChat(api.control, owner.user.userId, later);
  current = await selection(owner.client, owner.groupId);
  expect(current.mode).toBe("explicit");
  expect([...current.keys].sort()).toEqual([k0, k2, future].sort());

  expect(
    await changeSelection(owner.client, owner.groupId, toggleChat(current, k1)),
  ).toBe("changed");
  expect(
    await changeSelection(owner.client, owner.groupId, toggleChat(current, k0)),
  ).toBe("changed");
  current = await selection(owner.client, owner.groupId);
  expect([...current.keys].sort()).toEqual([k1, k2, future].sort());
  expect(stopFutureChats(current)).toBeNull();

  expect(
    await changeSelection(owner.client, owner.groupId, {
      kind: "assign",
      chatKey: "d".repeat(64),
    }),
  ).toBe("unknown_chat");
  expect(
    await changeSelection(owner.client, owner.groupId, {
      kind: "mode",
      mode: "all",
      expectedAccessEpoch: current.accessEpoch - 1,
    }),
  ).toBe("conflict");
});

test("a selection that changes while it is paged is read again from the start", async () => {
  const owner = await newGroup(2, "Paging");
  const keys = await seedGroupChats(api.control, owner.user.userId, 150);
  const start = await selection(owner.client, owner.groupId);
  await changeSelection(owner.client, owner.groupId, selectAll(start)!);
  const all = await selection(owner.client, owner.groupId);
  await changeSelection(owner.client, owner.groupId, stopFutureChats(all)!);

  const options = selectionQuery(
    owner.client,
    owner.user.userId,
    owner.groupId,
  );
  const observer = harness.mount(options);
  const first = await until(observer, idle);
  expect(first.hasNextPage).toBe(true);
  await changeSelection(owner.client, owner.groupId, {
    kind: "unassign",
    chatKey: keys[5]!,
  });
  await observer.fetchNextPage();
  const pages = observer.getCurrentResult().data?.pages as SelectionPage[];
  expect(readSelection(pages)).toEqual({ kind: "changed" });

  // The group screen resets the query, then reads every page again.
  const client = harness.client() as unknown as {
    resetQueries(filters: r<{ queryKey: readonly unknown[] }>): Promise<void>;
  };
  await client.resetQueries({ queryKey: options.queryKey });
  await until(observer, idle);
  while (observer.getCurrentResult().hasNextPage)
    await observer.fetchNextPage();
  const read = readSelection(
    observer.getCurrentResult().data?.pages as SelectionPage[],
  );
  if (read.kind !== "ready") throw new Error(`Selection is ${read.kind}`);
  expect(read.selection.complete).toBe(true);
  expect(read.selection.keys.size).toBe(149);
  expect(read.selection.keys.has(keys[5]!)).toBe(false);
});

test("an invite shows in the invitee's app by their sign-in address; they accept or decline it; members leave, owners cannot", async () => {
  const owner = await newGroup(3, "Members");
  const member = await signIn(4);
  const other = await signIn(5);
  expect(await inviteAndAccept(owner, member)).toBe("joined");
  const listed = await readGroupsPage(member.client, null);
  expect(listed.items).toMatchObject([
    { groupId: owner.groupId, name: "Members", role: "member" },
  ]);
  expect(await readReceivedInvitations(member.client)).toEqual([]);

  // A revoked invite leaves the invitee's app; a declined one leaves it too, and the owner's list with it.
  expect(
    (await inviteEmails(owner.client, owner.groupId, [other.user.email])).kind,
  ).toBe("invited");
  const pending = await readSpaceInvitationsPage(
    owner.client,
    owner.groupId,
    null,
  );
  if (pending.kind !== "listed") throw new Error("Expected the owner's list");
  expect(pending.items.map((item) => item.email)).toEqual([
    other.user.email.toLowerCase(),
  ]);
  expect(
    await revokeInvitation(
      owner.client,
      owner.groupId,
      pending.items[0]!.invitationId,
    ),
  ).toBe("revoked");
  expect(await readReceivedInvitations(other.client)).toEqual([]);
  await inviteEmails(owner.client, owner.groupId, [other.user.email]);
  const again = await readReceivedInvitations(other.client);
  expect(again).toHaveLength(1);
  expect(again[0]).toMatchObject({ spaceName: "Members", role: "member" });
  expect(await declineInvitation(other.client, again[0]!.invitationId)).toBe(
    "declined",
  );
  expect(await readReceivedInvitations(other.client)).toEqual([]);
  expect(
    await inviteEmails(member.client, owner.groupId, [other.user.email]),
  ).toEqual({ kind: "not_authorized", emails: [] });

  expect(await leaveGroup(owner.client, owner.groupId)).toBe("not_authorized");
  expect(await leaveGroup(member.client, owner.groupId)).toBe("changed");
  expect((await readGroupsPage(member.client, null)).items).toEqual([]);
});

// Chats as the phone lists them, keyed by the connector runtime's Go ChatKey
// (the shared vectors it is checked against).
const phoneChats = (
  JSON.parse(
    await readFile(
      new URL("../../fixtures/chat-key.json", import.meta.url),
      "utf8",
    ),
  ) as {
    vectors: {
      network: string;
      accountId: string;
      conversationId: string;
      chatKey: string;
    }[];
  }
).vectors
  .filter((vector) => vector.network === "whatsapp")
  .map((vector) => ({
    chatKey: vector.chatKey,
    chat: {
      network: "whatsapp" as const,
      accountId: vector.accountId,
      conversationId: vector.conversationId,
    },
  }));

test("the group screen registers one chat, assigns it, removes it and lists members", async () => {
  const owner = await newGroup(6, "One chat");
  const member = await signIn(7);
  expect(await inviteAndAccept(owner, member)).toBe("joined");
  // The sync hint: the selection the server holds when it runs.
  const hinted: Promise<Selection>[] = [];
  const hint = () => {
    hinted.push(selection(owner.client, owner.groupId));
  };

  let current = await selection(owner.client, owner.groupId);
  const target = phoneChats[1]!;
  const add = toggleChat(current, target.chatKey);
  expect(add).toEqual({ kind: "assign", chatKey: target.chatKey });
  const named = chatsToRegister(current, add, phoneChats);
  expect(named).toEqual([target]);
  expect(
    await changeRegisteredSelection(
      owner.client,
      owner.groupId,
      add,
      named,
      hint,
    ),
  ).toBe("changed");
  // The sync hears it once, after the chat is assigned.
  expect(hinted).toHaveLength(1);
  expect([...(await hinted[0]!).keys]).toEqual([target.chatKey]);
  const registered = await api.control.db
    .selectFrom("chats")
    .select("chat_key")
    .where("owner_tenant_id", "=", owner.user.userId)
    .execute();
  expect(registered).toEqual([{ chat_key: target.chatKey }]);
  current = await selection(owner.client, owner.groupId);
  expect(current.mode).toBe("explicit");
  expect([...current.keys]).toEqual([target.chatKey]);

  const drop = toggleChat(current, target.chatKey);
  expect(drop).toEqual({ kind: "unassign", chatKey: target.chatKey });
  expect(
    await changeRegisteredSelection(
      owner.client,
      owner.groupId,
      drop,
      chatsToRegister(current, drop, phoneChats),
      hint,
    ),
  ).toBe("changed");
  // Removing a chat registers it again too; the hint follows the change.
  expect(hinted).toHaveLength(2);
  expect((await hinted[1]!).keys.size).toBe(0);
  current = await selection(owner.client, owner.groupId);
  expect(current).toMatchObject({ mode: "explicit", complete: true });
  expect(current.keys.size).toBe(0);

  const listed = harness.mount(
    membersQuery(member.client, member.user.userId, owner.groupId),
  );
  await until(listed, idle);
  const read = readMembers(
    listed.getCurrentResult().data?.pages as MembersPage[],
  );
  if (read.kind !== "ready") throw new Error(`Members are ${read.kind}`);
  expect(
    read.members.map((item) => [item.memberTenantId, item.role, item.status]),
  ).toEqual([
    [member.user.userId, "member", "ready"],
    [owner.user.userId, "owner", "ready"],
  ]);
  expect(
    await setMemberRole(owner.client, owner.groupId, {
      memberTenantId: member.user.userId,
      role: "admin",
    }),
  ).toBe("changed");
  expect(
    await removeMember(member.client, owner.groupId, owner.user.userId),
  ).toBe("not_authorized");
  expect(
    await removeMember(owner.client, owner.groupId, member.user.userId),
  ).toBe("changed");
  expect(await readMembersPage(member.client, owner.groupId, null)).toEqual({
    kind: "not_authorized",
  });
  const remaining = await readMembersPage(owner.client, owner.groupId, null);
  expect(remaining).toMatchObject({
    kind: "members",
    items: [{ memberTenantId: owner.user.userId, role: "owner" }],
    next: null,
  });
});

test("a member's conversation reads the chat's replyable targets a page at a time (P2-06)", async () => {
  const owner = await newGroup(4, "Replyable");
  const member = await signIn(5);
  expect(await inviteAndAccept(owner, member)).toBe("joined");
  const [chatKey] = await seedGroupChats(api.control, owner.user.userId, 1);
  expect(
    await changeSelection(owner.client, owner.groupId, {
      kind: "assign",
      chatKey: chatKey!,
    }),
  ).toBe("changed");
  const t0 = Date.UTC(2026, 9, 1);
  // 150 messages a minute apart were flagged; the timeline on screen holds the first 120.
  await api.control.batch([
    ...flagReplyableTargets(
      api.control,
      Array.from({ length: 150 }, (_, index) => ({
        targetKey: index.toString(16).padStart(64, "0"),
        network: "whatsapp" as const,
        canonicalChatId: chatKey!,
        sourceMessageId: `message-${index}`,
        sentAt: t0 + index * 60_000,
        classifiedAt: t0,
      })),
    ),
    advanceChatProgress(api.control, {
      tenantId: owner.user.userId,
      chatKey: chatKey!,
      throughSeq: 150,
      throughAt: t0 + 149 * 60_000,
      now: t0,
    }),
  ]);
  const shown = [0, 60, 119].map(
    (index) =>
      ({
        sentAt: new Date(t0 + index * 60_000).toISOString(),
      }) as TimelineEvent,
  );
  const range = timelineRange(chatKey!, shown);
  expect(range).toEqual({
    chatKey: chatKey!,
    from: new Date(t0).toISOString(),
    to: new Date(t0 + 119 * 60_000 + 1).toISOString(),
  });
  const read = harness.mount(
    replyableQuery(
      member.client,
      { userId: member.user.userId, groupId: owner.groupId },
      range!,
    ),
  );
  await readAll(read);
  const pages = read.getCurrentResult().data?.pages as ReplyablePage[];
  expect(pages.map((page) => page.kind)).toEqual(["replyable", "replyable"]);
  const targets = replyableTargets(pages);
  expect([...targets.keys()]).toEqual(
    Array.from({ length: 120 }, (_, index) => `message-${index}`),
  );
  // Each target carries its suggestion target key and its time (P3-06).
  expect(targets.get("message-0")).toEqual({
    sourceMessageId: "message-0",
    targetKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    sentAt: new Date(t0).toISOString(),
  });
  expect(pages[0]).toMatchObject({
    processedThroughAt: new Date(t0 + 149 * 60_000).toISOString(),
  });
  // Pages of two access epochs never mix, and a non-member reads nothing.
  expect(replyableTargets([pages[0]!, { kind: "access_changed" }]).size).toBe(
    0,
  );
  const outsider = await signIn(3);
  const refused = harness.mount(
    replyableQuery(
      outsider.client,
      { userId: outsider.user.userId, groupId: owner.groupId },
      range!,
    ),
  );
  await readAll(refused);
  expect(refused.getCurrentResult().data?.pages).toEqual([
    { kind: "not_authorized" },
  ]);
});

test("the new Space flow makes the Space with every chat through Select All in one request and invites by email (UI-07)", async () => {
  const owner = await signIn(8);
  await seedGroupGrant(api.control, owner.user.userId, "grant-flow");
  const db = await (await localDatabase()).open();
  const invitee = users[3]!;
  let settled = 0;
  const run = creationRun(db, owner.client, owner.user.userId, () => {
    settled += 1;
  });
  const progress: string[] = [];
  const result = await startSpaceCreation(
    run,
    {
      name: " Flow ",
      all: true,
      chats: phoneChats,
      icon: null,
      emails: [invitee.email],
      linkToken: null,
      created: null,
    },
    (now) =>
      progress.push(
        `${now.selected ? "selected" : "created"} ${String(now.invited.length)}`,
      ),
    budget(),
  );
  if (result.kind !== "created") throw new Error(`Space ${result.kind}`);
  expect(progress).toEqual(["selected 0", "selected 1"]);
  // The Space is the owner's, under the trimmed name, and is listed.
  const listed = await readGroupsPage(owner.client, null);
  expect(listed.items).toEqual([
    expect.objectContaining({
      groupId: result.groupId,
      name: "Flow",
      role: "owner",
    }),
  ]);
  // Select All holds every chat the phone registered.
  const current = await selection(owner.client, result.groupId);
  expect(current.mode).toBe("all");
  expect([...current.keys].sort()).toEqual(
    phoneChats.map((chat) => chat.chatKey).sort(),
  );
  // The sync services hear the Space and its chats settled, once.
  expect(settled).toBe(1);
  // The invite went out with the Space: the invited person's app lists it, and they join from it.
  expect(result.seatsRefused).toBe(false);
  const member = await signIn(3);
  expect(
    await inviteAndAccept(
      { client: owner.client, groupId: result.groupId },
      member,
    ),
  ).toBe("joined");
});

test("a Space made with an icon and the invite link the owner shared before it existed: members read the icon, and the link admits people until it is revoked (P3-21, C137)", async () => {
  const owner = await signIn(9);
  await seedGroupGrant(api.control, owner.user.userId, "grant-links");
  const db = await (await localDatabase()).open();
  const icon = { glyph: "trophy", color: "purple" } as const;
  // The phone made the link's token when the owner shared it, before the Space existed.
  const token = newInviteToken((count) =>
    Uint8Array.from({ length: count }, (_, index) => (index * 7 + 3) % 256),
  );
  const result = await startSpaceCreation(
    creationRun(db, owner.client, owner.user.userId),
    {
      name: "Links",
      all: false,
      chats: phoneChats.slice(0, 1),
      icon,
      emails: [],
      linkToken: token,
      created: null,
    },
    () => undefined,
    budget(),
  );
  if (result.kind !== "created") throw new Error(`Space ${result.kind}`);
  const { groupId } = result;
  const links = await readInviteLinksPage(owner.client, groupId, null);
  if (links.kind !== "listed" || links.items[0] === undefined)
    throw new Error("Expected the shared link");
  const link = { ...links.items[0], token };
  expect((await readGroupsPage(owner.client, null)).items[0]?.icon).toEqual(
    icon,
  );
  // The link is listed with its uses and never with its token.
  const listed = await readInviteLinksPage(owner.client, groupId, null);
  expect(listed).toMatchObject({
    kind: "listed",
    items: [{ linkId: link.linkId, uses: 0, maxUses: link.maxUses }],
  });
  expect(JSON.stringify(listed)).not.toContain(link.token);

  // The share sheet sent the link with the token in it; opening it joins.
  const message = inviteMessage("Links", link.token);
  expect(message).toContain(`join/${token}`);
  const member = await signIn(10);
  // The answer names the Space, so the app can open it.
  expect(await joinSpace(member.client, token)).toEqual({
    kind: "joined",
    groupId,
    accessEpoch: expect.any(Number),
  });
  expect((await readGroupsPage(member.client, null)).items[0]).toMatchObject({
    groupId,
    role: "member",
    icon,
  });
  expect(await joinSpace(member.client, token)).toMatchObject({
    kind: "existing",
    groupId,
  });
  expect((await readInviteLinksPage(owner.client, groupId, null)).kind).toBe(
    "listed",
  );

  // A member reads no links, makes none and cannot change the icon; the owner can take it away.
  expect(await readInviteLinksPage(member.client, groupId, null)).toEqual({
    kind: "not_authorized",
  });
  expect(await createInviteLink(member.client, groupId)).toEqual({
    kind: "not_authorized",
  });
  expect(
    await setGroupIcon(member.client, groupId, { glyph: "home", color: "red" }),
  ).toBe("not_authorized");
  expect(await setGroupIcon(owner.client, groupId, null)).toBe("changed");
  expect((await readGroupsPage(member.client, null)).items[0]?.icon).toBeNull();

  // Revoked, the link admits nobody, and the member it admitted stays.
  expect(await revokeInviteLink(owner.client, groupId, link.linkId)).toBe(
    "revoked",
  );
  const outsider = await signIn(11);
  expect((await joinSpace(outsider.client, token)).kind).toBe(
    "invalid_invitation",
  );
  expect(await readInviteLinksPage(owner.client, groupId, null)).toEqual({
    kind: "listed",
    items: [],
    next: null,
  });
  expect((await readGroupsPage(member.client, null)).items).toHaveLength(1);
});
