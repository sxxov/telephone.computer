import { expect, test } from "bun:test";
import {
  createApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import { linkAnswerText } from "../../../packages/client/messenger/src/features/groups/invite-links";
import {
  acceptInvitation,
  inviteEmails,
} from "../../../packages/client/messenger/src/features/groups/invitations";
import {
  createInviteLink,
  joinSpace,
  readGroupsPage,
} from "../../../packages/client/messenger/src/features/groups/requests";
import {
  inviteAnswerText,
  joinAnswerText,
} from "../../../packages/client/messenger/src/features/groups/text";

// Seat limits in the app (BP-02, C134): the Space list carries how many members a downgrade left beyond the
// plan's seats, and a full Space's refusal reaches the app as `seat_limit` from each route that can give it.

const ORIGIN = "https://api.example.test";

/** The app's client over a scripted API: each path answers with the status and body the test gives it. */
function clientAnswering(
  answers: r<Record<string, { status: number; body: unknown }>>,
) {
  const fetch: ApiFetch = async (url) => {
    const answer = answers[new URL(url).pathname];
    if (answer === undefined) throw new Error(`Unscripted ${url}`);
    return Response.json(answer.body, { status: answer.status });
  };
  const memory = new Map<string, string>();
  return createApiClient({
    origin: ORIGIN,
    appVersion: "1.2.3",
    fetch,
    cookies: createSessionCookies(
      {
        getItemAsync: async (key: string) => memory.get(key) ?? null,
        setItemAsync: async (key: string, value: string) => {
          memory.set(key, value);
        },
        deleteItemAsync: async (key: string) => {
          memory.delete(key);
        },
      },
      ORIGIN,
      () => 1_000,
    ),
    onEvent: () => undefined,
  });
}

const SPACE = {
  name: "Family",
  status: "active",
  role: "owner",
  accessEpoch: 4,
  icon: null,
};

test("the Space list carries how many members a downgrade left beyond the seats, and a server without seat limits reads as none", async () => {
  const client = clientAnswering({
    "/v2/groups": {
      status: 200,
      body: {
        kind: "listed",
        items: [
          { ...SPACE, groupId: "over", overSeats: 3 },
          { ...SPACE, groupId: "within", overSeats: 0 },
          { ...SPACE, groupId: "older-server" },
        ],
        next: null,
      },
    },
  });
  const page = await readGroupsPage(client, null);
  expect(page.items.map((item) => [item.groupId, item.overSeats])).toEqual([
    ["over", 3],
    ["within", 0],
    ["older-server", 0],
  ]);
});

test("a full Space's refusal reaches the app from an invite, a link, a join and an accept, each said in words", async () => {
  const refused = { status: 403, body: { kind: "seat_limit" } };
  const client = clientAnswering({
    "/v2/groups/group-a/invitations": refused,
    "/v2/groups/group-a/invite-links": refused,
    "/v2/groups/join": refused,
    "/v2/groups/invitations/invite-1/accept": refused,
  });
  const invited = await inviteEmails(client, "group-a", ["mei@example.com"]);
  expect(invited).toEqual({ kind: "seat_limit", emails: [] });
  expect(await acceptInvitation(client, "invite-1")).toEqual({
    kind: "seat_limit",
  });
  const link = await createInviteLink(client, "group-a");
  expect(link).toEqual({ kind: "seat_limit" });
  expect(await joinSpace(client, "T".repeat(43))).toEqual({
    kind: "seat_limit",
  });

  for (const line of [
    inviteAnswerText("seat_limit"),
    linkAnswerText("seat_limit"),
    joinAnswerText("seat_limit"),
  ]) {
    expect(line).toMatch(/seats|full/u);
    expect(line).not.toMatch(/paid group|this group|the group/iu);
  }
  // The seat refusal is its own answer: it is neither a refusal of the person nor a silent success.
  expect(inviteAnswerText("seat_limit")).not.toBe(
    inviteAnswerText("not_authorized"),
  );
  expect(inviteAnswerText("invited")).toBe("");
  expect(inviteAnswerText(undefined)).toBe("");
  expect(linkAnswerText("created")).toBe("");
});
