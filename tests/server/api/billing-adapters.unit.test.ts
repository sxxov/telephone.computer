import { createAppStoreServerApi } from "@server/api/adapters/app-store-server";
import { createPlayDeveloperApi } from "@server/api/adapters/play-developer";
import { createManualClock } from "../../support/clock";
import { createLogger } from "@server/common/platform/logger";
import { describe, expect, test } from "bun:test";
import {
  decodeProtectedHeader,
  exportPKCS8,
  generateKeyPair,
  jwtVerify,
} from "jose";

const SIGNAL = new AbortController().signal;
const logger = createLogger({ service: "test", strict: true, sink: () => {} });
const PRODUCTION = "https://production.example.test/";
const SANDBOX = "https://sandbox.example.test/";

type Seen = { url: string; headers: Headers; body: string };
/** A fake network that answers each request from `answer` and remembers what it was asked. */
type Answer = (seen: r<Seen>) => Response | Promise<Response>;
function fakeNetwork(answer: Answer) {
  const seen: Seen[] = [];
  return {
    seen,
    request: async (request: Request) => {
      const record = {
        url: request.url,
        headers: request.headers,
        body: await request.text(),
      };
      seen.push(record);
      return answer(record);
    },
  };
}
const statusBody = (id: string) => ({
  data: [
    {
      subscriptionGroupIdentifier: "group",
      lastTransactions: [
        {
          originalTransactionId: id,
          status: 1,
          signedTransactionInfo: "signed.transaction.info",
          signedRenewalInfo: "signed.renewal.info",
        },
      ],
    },
  ],
});

describe("the App Store Server API adapter", () => {
  async function setup(answer: Answer, sandbox: string | null = SANDBOX) {
    const { privateKey, publicKey } = await generateKeyPair("ES256", {
      extractable: true,
    });
    const network = fakeNetwork(answer);
    const api = createAppStoreServerApi(
      {
        production: PRODUCTION,
        sandbox,
        bundleId: "computer.telephone.messenger",
        issuerId: "57246542-96fe-1a63-e053-0824d011072a",
        keyId: "ABCDE12345",
        privateKey: await exportPKCS8(privateKey),
        tokenTtlS: 300,
        requestTimeoutMs: 2000,
      },
      network.request,
      createManualClock(1_700_000_000_000),
      logger,
    );
    return { api, network, publicKey };
  }

  test("asks with a signed ES256 token and returns Apple's signed records unread", async () => {
    const { api, network, publicKey } = await setup(() =>
      Response.json(statusBody("original-1")),
    );
    expect(await api.subscriptionStatus("original-1", SIGNAL)).toEqual({
      signedTransactionInfo: "signed.transaction.info",
      signedRenewalInfo: "signed.renewal.info",
      status: 1,
    });
    const [request] = network.seen;
    expect(request!.url).toBe(
      `${PRODUCTION}inApps/v1/subscriptions/original-1`,
    );
    const token = /^Bearer (.+)$/.exec(
      request!.headers.get("authorization")!,
    )![1]!;
    expect(decodeProtectedHeader(token)).toEqual({
      alg: "ES256",
      kid: "ABCDE12345",
      typ: "JWT",
    });
    const { payload } = await jwtVerify(token, publicKey, {
      audience: "appstoreconnect-v1",
      issuer: "57246542-96fe-1a63-e053-0824d011072a",
      currentDate: new Date(1_700_000_000_000),
    });
    expect(payload).toMatchObject({
      bid: "computer.telephone.messenger",
      iat: 1_700_000_000,
      exp: 1_700_000_300,
    });
  });

  test("asks the sandbox after production does not know the transaction, and only production when sandbox is off", async () => {
    const both = await setup((seen) =>
      seen.url.startsWith(SANDBOX)
        ? Response.json(statusBody("original-1"))
        : new Response(null, { status: 404 }),
    );
    expect(
      (await both.api.subscriptionStatus("original-1", SIGNAL))?.status,
    ).toBe(1);
    expect(both.network.seen.map((one) => new URL(one.url).origin)).toEqual([
      "https://production.example.test",
      "https://sandbox.example.test",
    ]);
    const production = await setup(
      () => new Response(null, { status: 404 }),
      null,
    );
    expect(
      await production.api.subscriptionStatus("original-1", SIGNAL),
    ).toBeNull();
    expect(production.network.seen).toHaveLength(1);
  });

  test("answers null when the chain is not in the answer, and throws for a store that cannot answer", async () => {
    const other = await setup(() => Response.json(statusBody("another-chain")));
    expect(await other.api.subscriptionStatus("original-1", SIGNAL)).toBeNull();
    for (const [status, code] of [
      [429, "app_store_unreachable"],
      [503, "app_store_unreachable"],
      [401, "app_store_unexpected_status"],
    ] as const) {
      const failing = await setup(() => new Response(null, { status }));
      await expect(
        failing.api.subscriptionStatus("original-1", SIGNAL),
      ).rejects.toThrow(code);
    }
    const malformed = await setup(() => Response.json({ data: "nope" }));
    await expect(
      malformed.api.subscriptionStatus("original-1", SIGNAL),
    ).rejects.toThrow("app_store_answer_invalid");
  });
});

describe("the Play Developer API adapter", () => {
  const TOKEN_URI = "https://oauth.example.test/token";
  const API = "https://play.example.test/";
  const PURCHASE = `${API}androidpublisher/v3/applications/computer.telephone.messenger/purchases/subscriptionsv2/tokens/the-token`;

  async function setup(
    play: (seen: r<Seen>) => Response,
    token: (seen: r<Seen>) => Response = () =>
      Response.json({ access_token: "access-1", expires_in: 3600 }),
  ) {
    const { privateKey, publicKey } = await generateKeyPair("RS256", {
      extractable: true,
    });
    const clock = createManualClock(1_700_000_000_000);
    const network = fakeNetwork((seen) =>
      seen.url === TOKEN_URI ? token(seen) : play(seen),
    );
    const api = createPlayDeveloperApi(
      {
        apiUrl: API,
        packageName: "computer.telephone.messenger",
        account: {
          client_email: "play@example-project.iam.gserviceaccount.com",
          private_key: await exportPKCS8(privateKey),
          token_uri: TOKEN_URI,
        },
        tokenTtlS: 3600,
        renewBeforeMs: 60_000,
        requestTimeoutMs: 2000,
      },
      network.request,
      clock,
      logger,
    );
    return { api, network, publicKey, clock };
  }

  test("exchanges a signed assertion for an access token, reads the purchase with it, and reuses the token", async () => {
    const { api, network, publicKey } = await setup(() =>
      Response.json({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE" }),
    );
    expect(await api.subscription("the-token", SIGNAL)).toEqual({
      subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
    });
    await api.subscription("the-token", SIGNAL);
    const [exchange, read, again] = network.seen;
    expect(network.seen).toHaveLength(3);
    const form = new URLSearchParams(exchange!.body);
    expect(form.get("grant_type")).toBe(
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    );
    const { payload } = await jwtVerify(form.get("assertion")!, publicKey, {
      issuer: "play@example-project.iam.gserviceaccount.com",
      audience: TOKEN_URI,
      currentDate: new Date(1_700_000_000_000),
    });
    expect(payload).toMatchObject({
      scope: "https://www.googleapis.com/auth/androidpublisher",
      exp: 1_700_000_000 + 3600,
    });
    expect(read!.url).toBe(PURCHASE);
    expect(read!.headers.get("authorization")).toBe("Bearer access-1");
    expect(again!.url).toBe(PURCHASE);
  });

  test("renews the access token shortly before it ends", async () => {
    const { api, network, clock } = await setup(() => Response.json({}));
    await api.subscription("the-token", SIGNAL);
    clock.advance(3600_000 - 61_000);
    await api.subscription("the-token", SIGNAL);
    expect(network.seen.filter((one) => one.url === TOKEN_URI)).toHaveLength(1);
    clock.advance(2000);
    await api.subscription("the-token", SIGNAL);
    expect(network.seen.filter((one) => one.url === TOKEN_URI)).toHaveLength(2);
  });

  test("answers null for a token Play does not know or has forgotten, and throws otherwise", async () => {
    for (const status of [400, 404, 410]) {
      const { api } = await setup(() => new Response(null, { status }));
      expect(await api.subscription("the-token", SIGNAL)).toBeNull();
    }
    for (const [status, code] of [
      [429, "play_unreachable"],
      [500, "play_unreachable"],
      [403, "play_unauthorized"],
      [418, "play_unexpected_status"],
    ] as const) {
      const { api } = await setup(() => new Response(null, { status }));
      await expect(api.subscription("the-token", SIGNAL)).rejects.toThrow(code);
    }
  });

  test("forgets an access token Play refused, and reports a token endpoint that refuses the account", async () => {
    let calls = 0;
    const { api, network } = await setup(
      () => new Response(null, { status: ++calls === 1 ? 401 : 200 }),
    );
    await expect(api.subscription("the-token", SIGNAL)).rejects.toThrow(
      "play_unauthorized",
    );
    await api.subscription("the-token", SIGNAL).catch(() => undefined);
    expect(network.seen.filter((one) => one.url === TOKEN_URI)).toHaveLength(2);
    const refused = await setup(
      () => Response.json({}),
      () => new Response(null, { status: 401 }),
    );
    await expect(refused.api.subscription("the-token", SIGNAL)).rejects.toThrow(
      "play_unauthorized",
    );
  });
  test("cancels a purchase as the developer, with the same access token, and says gone for a token Play has nothing to cancel", async () => {
    const { api, network } = await setup(() => Response.json({}));
    expect(await api.cancel("the-token", SIGNAL)).toBe("cancelled");
    await api.subscription("the-token", SIGNAL);
    const [exchange, cancel] = network.seen;
    expect(exchange!.url).toBe(TOKEN_URI);
    expect(cancel!.url).toBe(`${PURCHASE}:cancel`);
    expect(cancel!.headers.get("authorization")).toBe("Bearer access-1");
    expect(JSON.parse(cancel!.body)).toEqual({
      cancellationContext: {
        cancellationType: "DEVELOPER_REQUESTED_STOP_PAYMENTS",
      },
    });
    // One token exchange served both calls.
    expect(network.seen.filter((one) => one.url === TOKEN_URI)).toHaveLength(1);
    for (const status of [400, 404, 410]) {
      const gone = await setup(() => new Response(null, { status }));
      expect(await gone.api.cancel("the-token", SIGNAL)).toBe("gone");
    }
  });

  test("throws, for the caller to try again, when Play cannot be reached or refuses the account", async () => {
    for (const [status, code] of [
      [429, "play_unreachable"],
      [503, "play_unreachable"],
      [401, "play_unauthorized"],
      [403, "play_unauthorized"],
      [418, "play_unexpected_status"],
    ] as const) {
      const { api } = await setup(() => new Response(null, { status }));
      await expect(api.cancel("the-token", SIGNAL)).rejects.toThrow(code);
    }
  });
});
