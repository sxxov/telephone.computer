import {
  ListSubscriptionsResult,
  SubmitPurchaseResult,
  type StorePurchase,
} from "@common/contracts/http/billing";
import {
  ListGroupsResult,
  type CreateGroupResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import type { ControlDb } from "@server/common/control-db/client";
import { type } from "arktype";
import { spawnAuthApi } from "./auth-harness-process";
import { mintPubSubToken, signInAs } from "./fake-provider";
import { groupUser, seedGroupChats, seedGroupUsers } from "./groups-fixture";
import { BUNDLE_ID, signAppleJws } from "./store-apple";
import { startFakeStores } from "./store-fake-server";
import { PLAY_PACKAGE } from "./store-play";
import { storeProductsSetting } from "./store-products";

export const PUSH_AUDIENCE = "https://api.example.test/webhooks/google-play";
export const PUSH_ACCOUNT = "pusher@example-project.iam.gserviceaccount.com";
export const DAY_MS = 24 * 60 * 60 * 1000;

type Api = Awaited<ReturnType<typeof spawnAuthApi>>;
type Session = Api["request"];

/** The API as its own process with the stores configured (or none), and the fake stores it asks. `env` adds settings, such as the staging plan bypass's. */
async function startStack(configured: boolean, env: r<Record<string, string>>) {
  const stores = await startFakeStores();
  try {
    const api = await spawnAuthApi({
      ...(configured
        ? {
            ...stores.env(storeProductsSetting(), PLAY_PACKAGE, BUNDLE_ID),
            PLAY_PUBSUB_AUDIENCE: PUSH_AUDIENCE,
            PLAY_PUBSUB_SERVICE_ACCOUNT: PUSH_ACCOUNT,
          }
        : {}),
      ...env,
    });
    return { api, stores };
  } catch (error) {
    await stores.stop();
    throw error;
  }
}

/** Seeded users, each signed in through the fake Apple and Google. */
async function signInPeople(
  control: ControlDb,
  newSession: () => Session,
  count: number,
) {
  const people = await seedGroupUsers(control, count);
  const sessions: Session[] = [];
  for (const person of people) {
    const session = newSession();
    const response = await signInAs(session, groupUser(person.email));
    await response.arrayBuffer();
    if (response.status !== 200)
      throw new Error("Billing fixture sign-in failed");
    sessions.push(session);
  }
  return { people, sessions };
}

/** What a signed-in user does: buy, list, create and list Spaces. */
function userCalls(sessions: readonly Session[]) {
  return {
    async submit(index: number, purchase: r<StorePurchase>, groupId?: string) {
      const response = await sessions[index]!("/v2/billing/purchases", {
        purchase,
        ...(groupId === undefined ? {} : { groupId }),
      });
      const result = parseResponse(SubmitPurchaseResult, await response.json());
      if (result instanceof type.errors || result.kind === "unsupported")
        throw new Error("Invalid purchase answer");
      return { status: response.status, result };
    },
    async subscriptions(index: number) {
      const response = await sessions[index]!("/v2/billing/subscriptions");
      const result = parseResponse(
        ListSubscriptionsResult,
        await response.json(),
      );
      if (result instanceof type.errors || result.kind !== "subscriptions")
        throw new Error("Invalid subscriptions answer");
      return result.items;
    },
    async createSpace(index: number, name = "Billed Space") {
      const response = await sessions[index]!("/v2/groups", {
        operationId: `create-${name}`,
        name,
      });
      return {
        status: response.status,
        result: (await response.json()) as CreateGroupResult,
      };
    },
    async spaces(index: number) {
      const response = await sessions[index]!("/v2/groups");
      const result = parseResponse(ListGroupsResult, await response.json());
      if (result instanceof type.errors || result.kind !== "listed")
        throw new Error("Invalid group list");
      return result.items;
    },
  };
}

/** What the stores do: post webhooks with no session, as they call them. */
function storeCalls(origin: string) {
  const post = (
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      // The API's test certificate authority is not in the system store.
      tls: { rejectUnauthorized: false },
    });
  return {
    appStoreWebhook: (signedPayload: string) =>
      post("/webhooks/app-store", { signedPayload }),
    /** A Pub/Sub push carrying `notification`, with Google's token unless `header` replaces it. */
    async playWebhook(
      notification: unknown,
      messageId: string,
      header?: string,
    ) {
      const token =
        header ??
        `Bearer ${await mintPubSubToken({ audience: PUSH_AUDIENCE, email: PUSH_ACCOUNT, lifetimeS: 4_000_000_000 })}`;
      return post(
        "/webhooks/google-play",
        {
          message: {
            data: Buffer.from(JSON.stringify(notification)).toString("base64"),
            messageId,
          },
          subscription: "projects/p/subscriptions/s",
        },
        { authorization: token },
      );
    },
    appleProof: (payload: r<Record<string, unknown>>) =>
      ({
        store: "app_store",
        signedTransaction: signAppleJws(payload),
      }) as const,
  };
}

/** Everything an end-to-end billing test needs: the API as its own process, the fake stores, signed-in users. */
export async function spawnBillingApi(
  options: r<{
    users?: number;
    stores?: boolean;
    env?: r<Record<string, string>>;
  }> = {},
) {
  const { api, stores } = await startStack(
    options.stores !== false,
    options.env ?? {},
  );
  const cleanup = async () => {
    try {
      await api.cleanup();
    } finally {
      await stores.stop();
    }
  };
  try {
    const { people, sessions } = await signInPeople(
      api.control,
      api.newSession,
      options.users ?? 2,
    );
    return {
      api,
      stores,
      people,
      sessions,
      userIds: people.map((person) => person.userId),
      cleanup,
      seedChats: (index: number, count: number) =>
        seedGroupChats(api.control, people[index]!.userId, count),
      ...userCalls(sessions),
      ...storeCalls(api.origin),
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
