import { errors, exportPKCS8, jwtVerify } from "jose";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { signAppleJws } from "./store-apple";

// A fake App Store Server API, Google OAuth token endpoint and Play Developer API on 127.0.0.1 for the API under
// test (P3-19). A test scripts what each store answers; the real adapters then run over real HTTP. The API's
// App Store key is checked: a request whose ES256 token was not signed by it is refused, as Apple would.

export type AppleEntry = {
  environment: "production" | "sandbox";
  status: number;
  transaction: r<Record<string, unknown>>;
  renewal?: r<Record<string, unknown>>;
};

export const APPLE_API_KEY_ID = "ABCDE12345";
export const APPLE_API_ISSUER = "57246542-96fe-1a63-e053-0824d011072a";

export class FakeStores {
  /** The scripted status of each subscription chain, by Apple's original transaction id. */
  readonly apple = new Map<string, AppleEntry>();
  /** The scripted purchase of each Play token. */
  readonly play = new Map<string, unknown>();
  /** A status to answer every request with, instead of the scripted answer: a store outage. */
  readonly outage = { apple: 0, play: 0 };
  /** What each store has been asked. */
  readonly requests: string[] = [];
  /** The Play tokens the API asked to cancel as the developer, in order (`purchases.subscriptionsv2.cancel`). */
  readonly playCancelled: string[] = [];
  readonly #applePair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  readonly #playPrivatePem: string;
  readonly #server: ReturnType<typeof Bun.serve>;

  private constructor(playPrivatePem: string) {
    this.#playPrivatePem = playPrivatePem;
    this.#server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => this.#answer(request),
    });
  }

  static async start(): Promise<FakeStores> {
    const play = generateKeyPairSync("rsa", { modulusLength: 2048 });
    return new FakeStores(await exportPKCS8(play.privateKey));
  }

  get origin(): string {
    return `http://127.0.0.1:${this.#server.port}`;
  }

  /** The settings that turn both stores on in the API under test, and point it at this server. */
  env(
    products: r<{ apple: string[]; play: string[] }>,
    packageName: string,
    bundleId: string,
  ) {
    const key = this.#applePair.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString()
      .replace(/-----[A-Z ]+-----|\s/g, "");
    return {
      FAKE_STORE_ORIGIN: this.origin,
      APP_STORE_BUNDLE_ID: bundleId,
      APP_STORE_PRODUCT_IDS: products.apple.join(","),
      APP_STORE_API_KEY_ID: APPLE_API_KEY_ID,
      APP_STORE_API_ISSUER_ID: APPLE_API_ISSUER,
      APP_STORE_API_KEY: key,
      PLAY_PACKAGE_NAME: packageName,
      PLAY_PRODUCT_IDS: products.play.join(","),
      PLAY_SERVICE_ACCOUNT: JSON.stringify({
        client_email: "play@example-project.iam.gserviceaccount.com",
        private_key: this.#playPrivatePem,
        token_uri: `${this.origin}/oauth/token`,
      }),
    };
  }

  stop() {
    return this.#server.stop(true);
  }

  #answer(request: Request): Promise<Response> | Response {
    const { pathname } = new URL(request.url);
    const apple =
      /^\/apple-(production|sandbox)\/inApps\/v1\/subscriptions\/(.+)$/.exec(
        pathname,
      );
    if (apple !== null)
      return this.#appleAnswer(
        request,
        apple[1]!,
        decodeURIComponent(apple[2]!),
      );
    if (pathname === "/oauth/token")
      return Response.json({ access_token: "play-access", expires_in: 3600 });
    const play = /\/purchases\/subscriptionsv2\/tokens\/(.+)$/.exec(pathname);
    if (play === null) return new Response(null, { status: 404 });
    const token = decodeURIComponent(play[1]!);
    return request.method === "POST" && token.endsWith(":cancel")
      ? this.#playCancel(request, token.slice(0, -":cancel".length))
      : this.#playAnswer(request, token);
  }

  /** The fake Play cancel: only a developer cancellation of a known token is accepted. */
  async #playCancel(request: Request, token: string) {
    this.requests.push(`play-cancel:${token}`);
    if (this.outage.play !== 0)
      return new Response(null, { status: this.outage.play });
    if (request.headers.get("authorization") !== "Bearer play-access")
      return new Response(null, { status: 401 });
    const body = (await request.json()) as {
      cancellationContext?: { cancellationType?: string };
    };
    if (
      body.cancellationContext?.cancellationType !==
      "DEVELOPER_REQUESTED_STOP_PAYMENTS"
    )
      return new Response(null, { status: 400 });
    if (!this.play.has(token)) return new Response(null, { status: 404 });
    this.playCancelled.push(token);
    return Response.json({});
  }

  /** The fake App Store Server API: the scripted status of one subscription chain, signed. */
  async #appleAnswer(request: Request, environment: string, id: string) {
    this.requests.push(`apple:${environment}:${id}`);
    const bearer = /^Bearer (.+)$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (bearer === undefined) return new Response(null, { status: 401 });
    try {
      await jwtVerify(bearer, this.#applePair.publicKey as KeyObject, {
        audience: "appstoreconnect-v1",
        issuer: APPLE_API_ISSUER,
        // The API's clock is a test clock near 1970 that moves by hand: only the signature is checked.
        clockTolerance: 4_000_000_000,
      });
    } catch (error) {
      if (!(error instanceof errors.JOSEError)) throw error;
      return new Response(null, { status: 401 });
    }
    if (this.outage.apple !== 0)
      return new Response(null, { status: this.outage.apple });
    const entry = this.apple.get(id);
    if (entry === undefined || entry.environment !== environment)
      return Response.json({ errorCode: 4040010 }, { status: 404 });
    return Response.json({
      environment,
      data: [
        {
          subscriptionGroupIdentifier: "group-1",
          lastTransactions: [
            {
              originalTransactionId: id,
              status: entry.status,
              signedTransactionInfo: signAppleJws(entry.transaction),
              ...(entry.renewal === undefined
                ? {}
                : { signedRenewalInfo: signAppleJws(entry.renewal) }),
            },
          ],
        },
      ],
    });
  }

  /** The fake Play Developer API: the scripted purchase of a token. */
  #playAnswer(request: Request, token: string) {
    this.requests.push(`play:${token}`);
    if (this.outage.play !== 0)
      return new Response(null, { status: this.outage.play });
    if (request.headers.get("authorization") !== "Bearer play-access")
      return new Response(null, { status: 401 });
    return this.play.has(token)
      ? Response.json(this.play.get(token))
      : new Response(null, { status: 404 });
  }
}

export const startFakeStores = () => FakeStores.start();
