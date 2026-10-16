import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { importPKCS8, SignJWT } from "jose";
import type { PlayDeveloperApi } from "../billing/google";
import type { PlayServiceAccount } from "../env";

export const PLAY_API_URL = "https://androidpublisher.googleapis.com/";
const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";

type Options = {
  apiUrl: string;
  packageName: string;
  account: r<PlayServiceAccount>;
  tokenTtlS: number;
  renewBeforeMs: number;
  requestTimeoutMs: number;
};

const TokenResponse = type({
  access_token: "string > 0",
  expires_in: "number.integer > 0",
});

/**
 * The Play Developer API (C129): `purchases.subscriptionsv2.get`, called as the owner's service account (an
 * owner input, granted access to the app in the Play Console). The access token comes from Google's OAuth
 * token endpoint for a short-lived RS256 assertion signed with the account's key, and is kept in memory until
 * shortly before it ends; another replica, or a restart, simply asks again.
 */
export function createPlayDeveloperApi(
  options: r<Options>,
  request: r<FetchRequest>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
): PlayDeveloperApi {
  const send = withFetchDeadline(request, {
    timeoutMs: options.requestTimeoutMs,
    code: "play_unreachable",
    event: "billing.store_timeout",
    logger,
  });
  const { account } = options;
  let key: ReturnType<typeof importPKCS8> | undefined;
  let cached: { token: string; until: number } | undefined;
  async function accessToken(signal: AbortSignal): Promise<string> {
    const now = clock.now();
    if (cached !== undefined && cached.until - options.renewBeforeMs > now)
      return cached.token;
    key ??= importPKCS8(account.private_key, "RS256");
    const issuedAt = Math.floor(now / 1000);
    const assertion = await new SignJWT({ scope: PLAY_SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(account.client_email)
      .setAudience(account.token_uri)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + options.tokenTtlS)
      .sign(await key);
    const response = await send(
      new Request(account.token_uri, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
        signal,
      }),
    );
    if (response.status === 429 || response.status >= 500)
      throw new AppError("play_unreachable", {});
    if (response.status !== 200) throw new AppError("play_unauthorized", {});
    const body = TokenResponse(await response.json());
    if (body instanceof type.errors)
      throw new AppError("play_answer_invalid", {});
    cached = { token: body.access_token, until: now + body.expires_in * 1000 };
    return body.access_token;
  }
  return {
    async subscription(token, signal) {
      const url = new URL(
        `androidpublisher/v3/applications/${encodeURIComponent(options.packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`,
        options.apiUrl,
      );
      const response = await send(
        new Request(url, {
          headers: { authorization: `Bearer ${await accessToken(signal)}` },
          signal,
        }),
      );
      // No such token, a malformed one, or one expired for good (Play forgets them after 60 days).
      if ([400, 404, 410].includes(response.status)) return null;
      if (response.status === 429 || response.status >= 500)
        throw new AppError("play_unreachable", {});
      if (response.status === 401 || response.status === 403) {
        // The cached token or the account's access is wrong: forget the token so the next call asks again.
        cached = undefined;
        throw new AppError("play_unauthorized", {});
      }
      if (response.status !== 200)
        throw new AppError("play_unexpected_status", {});
      return response.json();
    },
  };
}
