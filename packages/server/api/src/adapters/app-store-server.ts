import { parseResponse } from "@common/contracts/parse-response";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { importPKCS8, SignJWT } from "jose";
import type {
  AppleSubscriptionStatus,
  AppStoreServerApi,
} from "../billing/apple";

export const APP_STORE_API_PRODUCTION_URL =
  "https://api.storekit.itunes.apple.com/";
export const APP_STORE_API_SANDBOX_URL =
  "https://api.storekit-sandbox.itunes.apple.com/";
const AUDIENCE = "appstoreconnect-v1";

type Options = {
  production: string;
  /** Null when sandbox purchases are not accepted: Apple is then asked in production only. */
  sandbox: string | null;
  bundleId: string;
  issuerId: string;
  keyId: string;
  /** The `.p8` signing key as PKCS#8 PEM. */
  privateKey: string;
  tokenTtlS: number;
  requestTimeoutMs: number;
};

/** `GET /inApps/v1/subscriptions/{transactionId}`: the subscription groups of the transaction's customer. */
const StatusResponse = type({
  data: type({
    lastTransactions: type({
      originalTransactionId: "string > 0",
      status: "number.integer",
      signedTransactionInfo: "string > 0",
      "signedRenewalInfo?": "string > 0",
    }).array(),
  }).array(),
});

/**
 * The App Store Server API (C129): the status of one subscription, which Apple signs. The request carries a
 * short-lived ES256 token made from the owner's App Store Connect API key (the key id, the issuer id and the
 * `.p8` key; owner inputs). Production is asked first and the sandbox second, as Apple advises: a transaction
 * from a TestFlight or review build is unknown to production. The signed records go back unread; the caller
 * verifies them against Apple's certificates.
 */
export function createAppStoreServerApi(
  options: r<Options>,
  request: r<FetchRequest>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
): AppStoreServerApi {
  const send = withFetchDeadline(request, {
    timeoutMs: options.requestTimeoutMs,
    code: "app_store_unreachable",
    event: "billing.store_timeout",
    logger,
  });
  let key: ReturnType<typeof importPKCS8> | undefined;
  async function token(): Promise<string> {
    key ??= importPKCS8(options.privateKey, "ES256");
    const issuedAt = Math.floor(clock.now() / 1000);
    return new SignJWT({ bid: options.bundleId })
      .setProtectedHeader({ alg: "ES256", kid: options.keyId, typ: "JWT" })
      .setIssuer(options.issuerId)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + options.tokenTtlS)
      .setAudience(AUDIENCE)
      .sign(await key);
  }
  async function ask(
    base: string,
    id: string,
    signal: AbortSignal,
  ): Promise<AppleSubscriptionStatus | null> {
    const response = await send(
      new Request(
        new URL(`inApps/v1/subscriptions/${encodeURIComponent(id)}`, base),
        { headers: { authorization: `Bearer ${await token()}` }, signal },
      ),
    );
    if (response.status === 404) return null;
    if (response.status === 429 || response.status >= 500)
      throw new AppError("app_store_unreachable", {});
    if (response.status !== 200)
      throw new AppError("app_store_unexpected_status", {});
    const body = parseResponse(StatusResponse, await response.json());
    if (body instanceof type.errors || "kind" in body)
      throw new AppError("app_store_answer_invalid", {});
    for (const group of body.data) {
      const last = group.lastTransactions.find(
        (one) => one.originalTransactionId === id,
      );
      if (last !== undefined)
        return {
          signedTransactionInfo: last.signedTransactionInfo,
          signedRenewalInfo: last.signedRenewalInfo ?? null,
          status: last.status,
        };
    }
    return null;
  }
  return {
    async subscriptionStatus(originalTransactionId, signal) {
      const bases =
        options.sandbox === null
          ? [options.production]
          : [options.production, options.sandbox];
      for (const base of bases) {
        const found = await ask(base, originalTransactionId, signal);
        if (found !== null) return found;
      }
      return null;
    },
  };
}
