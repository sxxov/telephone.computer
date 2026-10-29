import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import type { AuthProvider } from "@common/contracts/http/auth";
import { RegisterChatsResult } from "@common/contracts/http/chats";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { CreateGroupResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { ArkErrors, type Type } from "arktype";
import { Database } from "bun:sqlite";
import { signInBody, type FakeUser } from "./fake-provider";

// What scripts/mobile-e2e-stack.ts seeds for each e2e user, so UI work finds the same data after every restart:
// two operator pilot grants more than the Spaces use (the app creates its own), the fake phone's chats
// registered with the server, and two paid Spaces with fixed ids.
//
// How the pieces reach the server. The chats live on the device: the app's fake WhatsApp connector
// (connector-runtime/go/fakeconnector/script.go, built with the `fakeconnector` tag) makes five chats, and the
// device registers them with `PUT /v2/chats` when it syncs. A chat key is SHA-256 over (network, account id,
// conversation id), and the account id is the number the first-run flow types at pairing (the default country
// +60 and 123456789: FAKE_ACCOUNT_ID). Decision: the stack registers those five chats itself, through a seed
// device of the user (the real `POST /v2/devices` and `PUT /v2/chats`), so a Space can name them before the app
// has paired or synced; a Space made with `selection: explicit` requires its chats to be registered
// (`unknown_chat` otherwise). The app registers the same keys again later, which changes nothing. A build that
// pairs with another number gets other chat keys, and the seeded Spaces then hold none of its chats.
// The seed device is revoked at the end so Settings does not list a phone the person never had.
//
// Fixed ids. `POST /v2/groups` makes the group's id itself (uuidv7, not an input), so the stack creates both
// Spaces through it (the real rows: entitlement from the pilot grant, owner member, assignments, change feed,
// tenant database) and then, with the API stopped, replaces each generated id by the fixed one in every text
// column of the control database (`renameSpaceIds`). The ids are UUIDv7-shaped (version 7, variant 8), and
// Falcon team sorts before Lunch plans, the order the Space list pages in.

/** The number the first-run flow's pairing types (+60, 123456789) without the plus: the fake chats' account id. */
export const FAKE_ACCOUNT_ID = "60123456789";

/** The conversation ids of the fake phone's five chats (fakeconnector/script.go), by the name the app shows. */
const FAKE_CONVERSATIONS = {
  "Project Falcon": "120363000000000101@g.us",
  "Aisha Rahman": "201000000001@lid",
  Mum: "201000000004@lid",
  "Badminton Club": "120363000000000102@g.us",
  "+1 555-010-0006 ~Ben": "201000000002@lid",
} as const;
type FakeChat = keyof typeof FAKE_CONVERSATIONS;

/** The Spaces every e2e user has, and the chats each holds. Mum is in no Space. */
const SPACES: readonly {
  readonly key: "falconTeam" | "lunchPlans";
  readonly name: string;
  readonly chats: readonly FakeChat[];
}[] = [
  {
    key: "falconTeam",
    name: "Falcon team",
    chats: [
      "Project Falcon",
      "Aisha Rahman",
      "Badminton Club",
      "+1 555-010-0006 ~Ben",
    ],
  },
  {
    key: "lunchPlans",
    name: "Lunch plans",
    chats: ["Aisha Rahman", "Badminton Club"],
  },
];

export type SpaceIds = { falconTeam: string; lunchPlans: string };

/** The fixed Space ids by provider (a group id is unique in the database, so the two users cannot share them). */
export const FIXED_SPACE_IDS: Readonly<Record<AuthProvider, SpaceIds>> = {
  google: {
    falconTeam: "01a18327-0000-7000-8000-00000000fa01",
    lunchPlans: "01a18327-0000-7000-8000-00000000fa02",
  },
  apple: {
    falconTeam: "01a18327-0000-7000-8000-0000000a0f01",
    lunchPlans: "01a18327-0000-7000-8000-0000000a0f02",
  },
};

/** The operator grants each user gets: two fund the seeded Spaces, two stay for Spaces the app creates. */
const PILOT_GRANTS = 4;
const APP_ORIGIN = "telephone-computer://";
const SEED_INSTALLATION = "e2e-seed-device";
const SEED_WAIT_MS = 60_000;
const SEED_POLL_MS = 100;

/** One signed-in caller of the stack's API: a request that keeps the session's cookies. */
type Caller = (
  path: string,
  body?: r<Record<string, unknown>>,
  method?: "GET" | "POST" | "PUT" | "DELETE",
) => Promise<Response>;

export function callerOf(origin: string, appVersion: string): Caller {
  const cookies = new Map<string, string>();
  return async (path, body, method) => {
    const response = await fetch(`${origin}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        [APP_VERSION_HEADER]: appVersion,
        // The origin the app announces (its client sends the same); Better Auth trusts it.
        "expo-origin": APP_ORIGIN,
        // Better Auth checks the origin of any request that has a Cookie header, even an empty one.
        ...(cookies.size === 0
          ? {}
          : {
              Cookie: Array.from(cookies, ([n, v]) => `${n}=${v}`).join("; "),
            }),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";", 1)[0]!;
      const at = pair.indexOf("=");
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };
}

/** Signs the e2e user of a provider in through its fake, which creates it, and gives it the pilot grants. */
export async function seedUser(
  origin: string,
  controlDb: string,
  user: r<FakeUser>,
  appVersion: string,
): Promise<Caller> {
  const caller = callerOf(origin, appVersion);
  const response = await caller(
    "/api/auth/sign-in/social",
    await signInBody(user),
  );
  const body = (await response.json()) as { user?: { id?: string } };
  const userId = body.user?.id;
  if (!response.ok || userId === undefined)
    throw new Error(`sign-in failed: ${response.status}`);
  const db = new Database(controlDb);
  try {
    db.run("PRAGMA busy_timeout = 10000");
    for (let grant = 1; grant <= PILOT_GRANTS; grant++)
      db.run(
        "INSERT OR IGNORE INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id) VALUES (?, ?, ?, NULL)",
        [`e2e-grant-${user.provider}-${grant}`, userId, Date.now()],
      );
  } finally {
    db.close();
  }
  return caller;
}

/** The answer in the contract's own type: the route's shape, or an error that names what was being asked. */
async function readKind<S extends Type>(
  schema: S,
  response: Response,
  what: string,
): Promise<S["infer"]> {
  const parsed: unknown = parseResponse(schema, await response.json());
  if (
    parsed instanceof ArkErrors ||
    (typeof parsed === "object" &&
      parsed !== null &&
      "kind" in parsed &&
      parsed.kind === "unsupported")
  )
    throw new Error(`${what}: an unreadable answer (${response.status})`);
  return parsed as S["infer"];
}

/**
 * Registers the fake phone's chats through a seed device and creates the user's two Spaces; returns the ids the
 * API made for them. Both go through the real routes with the user's own session.
 */
export async function seedSpaces(caller: Caller): Promise<SpaceIds> {
  const device = await readKind(
    RegisterDeviceResult,
    await caller("/v2/devices", { installationId: SEED_INSTALLATION }),
    "device registration",
  );
  if (device.kind !== "registered")
    throw new Error(`device registration answered ${device.kind}`);
  const names = Object.keys(FAKE_CONVERSATIONS) as FakeChat[];
  const registered = await readKind(
    RegisterChatsResult,
    await caller(
      "/v2/chats",
      {
        chats: names.map((name) => ({
          network: "whatsapp",
          accountId: FAKE_ACCOUNT_ID,
          conversationId: FAKE_CONVERSATIONS[name],
        })),
      },
      "PUT",
    ),
    "chat registration",
  );
  if (registered.kind !== "registered")
    throw new Error(`chat registration answered ${registered.kind}`);
  const keys = new Map(
    names.map((name, i) => [name, registered.items[i]!.chatKey]),
  );
  const ids: Partial<SpaceIds> = {};
  for (const space of SPACES) {
    const created = await readKind(
      CreateGroupResult,
      await caller("/v2/groups", {
        operationId: `e2e-seed-${space.key}`,
        name: space.name,
        selection: {
          mode: "explicit",
          chatKeys: space.chats.map((name) => keys.get(name)!),
        },
      }),
      `creating ${space.name}`,
    );
    if (created.kind !== "created")
      throw new Error(`creating ${space.name} answered ${created.kind}`);
    ids[space.key] = created.groupId;
  }
  const revoked = await caller(
    `/v2/devices/${device.deviceId}`,
    undefined,
    "DELETE",
  );
  await revoked.arrayBuffer();
  if (!revoked.ok)
    throw new Error(`revoking the seed device: ${revoked.status}`);
  return ids as SpaceIds;
}

/** Resolves once every Space is active (its owner's tenant database is made); the rows decide, not a timer alone. */
export async function waitForActive(controlDb: string): Promise<void> {
  const deadline = Date.now() + SEED_WAIT_MS;
  const db = new Database(controlDb, { readonly: true });
  try {
    for (;;) {
      const pending = db
        .query("SELECT count(*) AS n FROM groups WHERE status != 'active'")
        .get() as { n: number };
      if (pending.n === 0) return;
      if (Date.now() > deadline)
        throw new Error("a seeded Space did not become active");
      await Bun.sleep(SEED_POLL_MS);
    }
  } finally {
    db.close();
  }
}

/**
 * Replaces each generated Space id by its fixed one in every text column of the control database. Run with the
 * API stopped: nothing else writes, and no replica holds the old ids. The ids are 36-character UUIDs, so the
 * replacement touches only the columns that hold them (keys, references, the change feed, job payloads).
 */
export function renameSpaceIds(
  controlDb: string,
  renames: readonly { from: string; to: string }[],
): void {
  const db = new Database(controlDb);
  try {
    db.run("PRAGMA busy_timeout = 10000");
    db.run("PRAGMA foreign_keys = OFF");
    const columns = db
      .query(
        `SELECT m.name AS tbl, p.name AS col FROM sqlite_master AS m, pragma_table_info(m.name) AS p
         WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND upper(p.type) LIKE '%TEXT%'`,
      )
      .all() as { tbl: string; col: string }[];
    db.transaction(() => {
      for (const { from, to } of renames)
        for (const { tbl, col } of columns)
          db.run(
            `UPDATE "${tbl}" SET "${col}" = replace("${col}", ?1, ?2) WHERE instr("${col}", ?1) > 0`,
            [from, to],
          );
    })();
  } finally {
    db.close();
  }
}
