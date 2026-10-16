import type { AuthProvider } from "@common/contracts/http/auth";
import {
  DeleteAccount,
  type DeleteAccountResult,
  type InvalidAccountRequest,
} from "@common/contracts/http/account";
import type { ControlDb } from "@server/common/control-db/client";
import {
  deleteAccount,
  takeDeletionAttempt,
} from "@server/common/control-db/queries/account-deletion";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { ACCOUNT_DELETION_POLICY } from "../limits";

const invalidRequest: r<InvalidAccountRequest> = { kind: "invalid_request" };
const status = {
  deleted: 200,
  existing: 200,
  confirmation_refused: 403,
  too_many_attempts: 429,
  unauthenticated: 401,
} satisfies Record<DeleteAccountResult["kind"], ContentfulStatusCode>;

/** Whether the identity token is a fresh one of the signed-in user's provider account, as the auth boundary checks it. */
type ConfirmAccount = (
  userId: string,
  provider: AuthProvider,
  token: string,
  nonce: string,
  signal: AbortSignal,
) => Promise<boolean>;

function accountResult(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  result: r<DeleteAccountResult | InvalidAccountRequest>,
  code: ContentfulStatusCode,
): Response {
  logger.info("account.deletion_request", {
    requestId: context.get("requestId"),
    kind: result.kind,
  });
  return context.json(result, code);
}

/** The request's body, checked once against the strict schema; no query is accepted. */
async function readConfirmation(
  context: Context<ApiEnvironment>,
): Promise<DeleteAccount | null> {
  if (Object.keys(context.req.queries()).length > 0) return null;
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const input = DeleteAccount(body);
  return input instanceof ArkErrors ? null : input;
}

/**
 * `DELETE /v2/me` (P3-15, C126): the signed-in user deletes their account, confirming
 * with a fresh identity token of their provider account in the same request. A refused
 * token changes nothing.
 * The erasure of what the account's id names continues in the sweep.
 */
export function createAccountDeletionRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  confirm: r<ConfirmAccount>,
  policy: r<typeof ACCOUNT_DELETION_POLICY> = ACCOUNT_DELETION_POLICY,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.delete("/me", async (context) => {
    const input = await readConfirmation(context);
    if (input === null)
      return accountResult(context, logger, invalidRequest, 400);
    const { signal } = context.req.raw;
    const { userId } = context.get("actor");
    // Counted before the token is checked, so a try costs an attempt whatever it answers.
    const attempt = await takeDeletionAttempt(
      control,
      userId,
      clock.now(),
      policy,
      signal,
    );
    if (attempt.kind === "locked") {
      context.header("Retry-After", String(attempt.retryAfterSeconds));
      return accountResult(
        context,
        logger,
        {
          kind: "too_many_attempts",
          retryAfterSeconds: attempt.retryAfterSeconds,
        },
        status.too_many_attempts,
      );
    }
    if (
      !(await confirm(
        userId,
        input.provider,
        input.idToken,
        input.nonce,
        signal,
      ))
    )
      return accountResult(
        context,
        logger,
        { kind: "confirmation_refused" },
        status.confirmation_refused,
      );
    const result = await deleteAccount(control, userId, clock.now(), signal);
    return accountResult(context, logger, result, status[result.kind]);
  });
  return routes;
}
