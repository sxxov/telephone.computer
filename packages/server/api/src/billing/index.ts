import { AppError } from "@server/common/platform/errors";
import type { Clock } from "@server/common/platform/clock";
import type { FetchRequest } from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import type { JWTVerifyGetKey } from "jose";
import {
  APP_STORE_API_PRODUCTION_URL,
  APP_STORE_API_SANDBOX_URL,
  createAppStoreServerApi,
} from "../adapters/app-store-server";
import {
  createPlayDeveloperApi,
  PLAY_API_URL,
} from "../adapters/play-developer";
import { parsePlayServiceAccount, type Env } from "../env";
import {
  APP_STORE_API_TOKEN_TTL_S,
  PLAY_TOKEN_RENEW_BEFORE_MS,
  PLAY_TOKEN_TTL_S,
  PUBSUB_CLOCK_TOLERANCE_S,
  STORE_CLOCK_SKEW_MS,
  STORE_REQUEST_TIMEOUT_MS,
} from "../limits";
import { createAppleVerifier, type AppleVerifier } from "./apple";
import { createAppleJwsVerifier } from "./apple-chain";
import { createGoogleVerifier, type GoogleVerifier } from "./google";
import { parseStoreProducts, type StoreProducts } from "./products";
import { createPubSubVerifier, type PubSubVerifier } from "./pubsub";

/** The store verifiers the API runs with; a store the owner has not configured is undefined. */
export type StoreVerifiers = {
  apple: AppleVerifier | undefined;
  google: GoogleVerifier | undefined;
  pubsub: PubSubVerifier | undefined;
};

type StoreEnv = Pick<
  Env,
  | "APP_STORE_BUNDLE_ID"
  | "STORE_PRODUCTS"
  | "APP_STORE_API_KEY_ID"
  | "APP_STORE_API_ISSUER_ID"
  | "APP_STORE_API_KEY"
  | "PLAY_PACKAGE_NAME"
  | "PLAY_SERVICE_ACCOUNT"
  | "PLAY_PUBSUB_AUDIENCE"
  | "PLAY_PUBSUB_SERVICE_ACCOUNT"
  | "STORE_ALLOW_SANDBOX"
>;

type StoreDeps = {
  env: r<StoreEnv>;
  /** Apple's root certificates (DER): production passes Apple Root CA - G3, tests their own. */
  appleRoots: readonly Uint8Array[];
  /** Google's published signing keys, for the Pub/Sub push token. */
  googleKeys: JWTVerifyGetKey;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
  /** The network the stores' APIs are reached through. */
  request: r<FetchRequest>;
  /** Where the stores' APIs are; tests point them at local servers. */
  endpoints?: r<{
    appStoreProduction: string;
    appStoreSandbox: string;
    playApi: string;
  }>;
};

function wrapKey(body: string): string {
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----`;
}

const present = (value: string | undefined): value is string =>
  value !== undefined && value !== "";

type Endpoints = NonNullable<StoreDeps["endpoints"]>;

/** The App Store Server API client, when all three values of its key are set; some of them is an error. */
function appStoreApi(
  deps: r<StoreDeps>,
  endpoints: r<Endpoints>,
  bundleId: string,
  allowSandbox: boolean,
) {
  const { env } = deps;
  const values = [
    env.APP_STORE_API_KEY_ID,
    env.APP_STORE_API_ISSUER_ID,
    env.APP_STORE_API_KEY,
  ];
  if (!values.some(present)) return undefined;
  if (!values.every(present))
    throw new AppError("store_billing_app_store_api_incomplete", {});
  return createAppStoreServerApi(
    {
      production: endpoints.appStoreProduction,
      sandbox: allowSandbox ? endpoints.appStoreSandbox : null,
      bundleId,
      issuerId: env.APP_STORE_API_ISSUER_ID!,
      keyId: env.APP_STORE_API_KEY_ID!,
      privateKey: wrapKey(env.APP_STORE_API_KEY!),
      tokenTtlS: APP_STORE_API_TOKEN_TTL_S,
      requestTimeoutMs: STORE_REQUEST_TIMEOUT_MS,
    },
    deps.request,
    deps.clock,
    deps.logger,
  );
}

function appleVerifier(
  deps: r<StoreDeps>,
  endpoints: r<Endpoints>,
  products: r<StoreProducts>,
  allowSandbox: boolean,
): AppleVerifier | undefined {
  const { env, clock, logger } = deps;
  if (products.appStore.size === 0) return undefined;
  const bundleId = env.APP_STORE_BUNDLE_ID;
  if (!present(bundleId))
    throw new AppError("store_billing_app_store_incomplete", {});
  return createAppleVerifier({
    config: { bundleId, products: products.appStore, allowSandbox },
    verifyJws: createAppleJwsVerifier({
      roots: deps.appleRoots,
      now: () => clock.now(),
      skewMs: STORE_CLOCK_SKEW_MS,
    }),
    api: appStoreApi(deps, endpoints, bundleId, allowSandbox),
    clock,
    logger,
  });
}

function googleVerifier(
  deps: r<StoreDeps>,
  endpoints: r<Endpoints>,
  products: r<StoreProducts>,
  allowSandbox: boolean,
): GoogleVerifier | undefined {
  const { env, clock, logger } = deps;
  if (products.googlePlay.size === 0) return undefined;
  const account = present(env.PLAY_SERVICE_ACCOUNT)
    ? parsePlayServiceAccount(env.PLAY_SERVICE_ACCOUNT)
    : null;
  const packageName = env.PLAY_PACKAGE_NAME;
  if (!present(packageName) || account === null)
    throw new AppError("store_billing_play_incomplete", {});
  return createGoogleVerifier({
    config: { packageName, products: products.googlePlay, allowSandbox },
    api: createPlayDeveloperApi(
      {
        apiUrl: endpoints.playApi,
        packageName,
        account,
        tokenTtlS: PLAY_TOKEN_TTL_S,
        renewBeforeMs: PLAY_TOKEN_RENEW_BEFORE_MS,
        requestTimeoutMs: STORE_REQUEST_TIMEOUT_MS,
      },
      deps.request,
      clock,
      logger,
    ),
    clock,
    logger,
  });
}

/** Pub/Sub's push check, when Play is on and both of its values are set; one of them alone is an error. */
function pubsubVerifier(deps: r<StoreDeps>, playOn: boolean) {
  const audience = deps.env.PLAY_PUBSUB_AUDIENCE;
  const serviceAccount = deps.env.PLAY_PUBSUB_SERVICE_ACCOUNT;
  if (present(audience) !== present(serviceAccount))
    throw new AppError("store_billing_pubsub_incomplete", {});
  if (!playOn || !present(audience) || !present(serviceAccount))
    return undefined;
  return createPubSubVerifier({
    keys: deps.googleKeys,
    audience,
    serviceAccount,
    clock: deps.clock,
    toleranceS: PUBSUB_CLOCK_TOLERANCE_S,
    logger: deps.logger,
  });
}

/**
 * Builds the verifiers the environment configures (C129). A store with no products in `STORE_PRODUCTS` is off; one
 * with only part of its settings is a startup error, never a store that quietly refuses every purchase.
 */
export function createStoreVerifiers(deps: r<StoreDeps>): StoreVerifiers {
  const endpoints = deps.endpoints ?? {
    appStoreProduction: APP_STORE_API_PRODUCTION_URL,
    appStoreSandbox: APP_STORE_API_SANDBOX_URL,
    playApi: PLAY_API_URL,
  };
  const allowSandbox = deps.env.STORE_ALLOW_SANDBOX !== "false";
  const products = parseStoreProducts(deps.env.STORE_PRODUCTS ?? "");
  if (products === null)
    throw new AppError("store_billing_products_invalid", {});
  const google = googleVerifier(deps, endpoints, products, allowSandbox);
  return {
    apple: appleVerifier(deps, endpoints, products, allowSandbox),
    google,
    pubsub: pubsubVerifier(deps, google !== undefined),
  };
}
