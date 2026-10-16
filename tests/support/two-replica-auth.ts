import { Me } from "@common/contracts/http/me";
import { parseResponse } from "@common/contracts/parse-response";
import type { ControlDb } from "@server/common/control-db/client";
import { type } from "arktype";
import type { ApiCluster, Sent } from "./api-cluster";
import { signInBody, type FakeUser } from "./fake-provider";
import {
  delivered,
  expectStatus,
  readJson,
  unexpectedLoss,
  type LoadDriver,
  type Outcome,
  type PhaseKill,
} from "./two-replica-ops";

const SIGN_IN_PATH = "/api/auth/sign-in/social";

type SessionRequest = ReturnType<ApiCluster["session"]>;
// A person at Apple or Google (alternating by index) with their own session on the cluster.
export type ClusterAccount = FakeUser & {
  index: number;
  request: SessionRequest;
};
export type ClusterUser = ClusterAccount & { userId: string };

export function makeAccounts(cluster: r<ApiCluster>, count: number) {
  return Array.from({ length: count }, (_, index): ClusterAccount => ({
    index,
    provider: index % 2 === 0 ? "apple" : "google",
    subject: `cluster-subject-${index}`,
    email: `cluster-user-${index}@example.test`,
    request: cluster.session(),
  }));
}

// Signs the person in with a token the provider mints now. Every attempt carries a fresh
// token: a nonce is single-use, and a lost or killed attempt may or may not have taken it.
export async function providerSignIn(
  request: r<SessionRequest>,
  user: r<FakeUser>,
  options: r<{ killAt?: number; slot?: number }> = {},
): Promise<Sent> {
  return request(SIGN_IN_PATH, {
    body: await signInBody(user),
    ...options,
  });
}

// Reads the control DB, never the API, so a probe cannot create anything. The user and its
// provider account commit together: an account row means the sign-in happened, and a user
// without one would be a transaction that committed partly.
async function signedUp(
  control: ControlDb,
  account: r<ClusterAccount>,
): Promise<Outcome<void>> {
  const row = await control.db
    .selectFrom("account")
    .select("userId")
    .where("providerId", "=", account.provider)
    .where("accountId", "=", account.subject)
    .executeTakeFirst();
  if (row !== undefined) return { kind: "happened", value: undefined };
  const user = await control.db
    .selectFrom("user")
    .select("id")
    .where("email", "=", account.email)
    .executeTakeFirst();
  if (user !== undefined)
    throw new Error("A sign-up committed a user without its provider account");
  return { kind: "not_happened" };
}

// The first sign-in of each account creates its user. The kill hits one account's request at
// its seeded point, and the batches of one run kill at different points of the account
// transaction. Returns the replica that handled each account's last attempt.
export async function signUp(
  driver: r<LoadDriver>,
  control: ControlDb,
  accounts: r<ClusterAccount[]>,
  kill: PhaseKill,
) {
  const handled = new Map<number, number>();
  await driver.phase(accounts, kill, async (account, killAt) => {
    await driver.write(
      {
        name: "sign_up",
        send: async (point) => {
          const sent = await providerSignIn(account.request, account, {
            ...(point === undefined ? {} : { killAt: point }),
          });
          handled.set(account.index, sent.slot);
          return sent;
        },
        accept: async (response) => {
          await expectStatus(response, 200, "sign_up");
        },
        probe: () => signedUp(control, account),
      },
      killAt,
    );
  });
  return handled;
}

// Every account signs in again from a new session on the replica that did not create it, and
// reads itself through the one that did: the user, its session and its single-use nonce all
// live in the control DB. Replaying that sign-in's token on the first replica is refused.
// No kill is planned: a pinned replica must stay up.
export async function signIn(
  driver: r<LoadDriver>,
  accounts: r<ClusterAccount[]>,
  handled: r<ReadonlyMap<number, number>>,
) {
  const users: ClusterUser[] = [];
  await driver.phase(accounts, undefined, async (account) => {
    const home = handled.get(account.index);
    if (home === undefined) throw new Error("An account never signed up");
    const away = (home + 1) % driver.cluster.replicas.length;
    const request = driver.cluster.session();
    let body: Awaited<ReturnType<typeof signInBody>> | undefined;
    await driver.write({
      name: "sign_in",
      send: async () => {
        body = await signInBody(account);
        return request(SIGN_IN_PATH, { body, slot: away });
      },
      accept: async (response) => {
        await expectStatus(response, 200, "sign_in");
      },
      probe: unexpectedLoss("sign_in"),
    });
    const replay = await driver.cluster.session()(SIGN_IN_PATH, {
      body: body!,
      slot: home,
    });
    await expectStatus(delivered(replay, "sign_in_replay"), 401, "replay");
    const me = parseResponse(
      Me,
      await readJson(
        delivered(await request("/v2/me", { slot: home }), "me"),
        200,
        "me",
      ),
    );
    if (
      me instanceof type.errors ||
      "kind" in me ||
      !me.emailVerified ||
      me.email !== account.email
    )
      throw new Error("A signed-in user could not read itself");
    users.push({ ...account, request, userId: me.userId });
  });
  return users.sort((left, right) => left.index - right.index);
}
