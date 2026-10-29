import {
  PlanBypass,
  RestorePurchases,
  SubmitPurchase,
  SubscriptionsPage,
  type InvalidBillingRequest,
  type SubmitPurchaseResult,
} from "@common/contracts/http/billing";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type, type Type } from "arktype";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import type { PlanBypassService } from "../billing/plan-bypass";
import type { BillingService, NotificationOutcome } from "../billing/service";
import { STORE_WEBHOOK_BODY_LIMIT_BYTES } from "../limits";

// Apple posts `{ "signedPayload": "<JWS>" }`; the JWS is checked by the service.
const AppStoreBody = type({ signedPayload: "string > 0" });
const invalidRequest: r<InvalidBillingRequest> = { kind: "invalid_request" };

// `unavailable` is 409, not 503, so the app reads its body: the app treats every 5xx as a failed request.
const purchaseStatus = {
  verified: 200,
  pending: 202,
  refused: 422,
  group_not_billable: 409,
  unavailable: 409,
} satisfies Record<SubmitPurchaseResult["kind"], ContentfulStatusCode>;
const notificationStatus = {
  processed: 200,
  duplicate: 200,
  ignored: 200,
  unauthenticated: 401,
  invalid: 400,
  unavailable: 503,
} satisfies Record<NotificationOutcome, ContentfulStatusCode>;

type Logger = r<ReturnType<typeof createLogger>>;

/** Reads the JSON body once and validates it against the contract; a bad one is answered 400. */
async function readBody<S extends Type>(
  context: Context<ApiEnvironment>,
  schema: S,
): Promise<S["infer"] | Response> {
  let value: unknown;
  try {
    value = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return context.json(invalidRequest, 400);
    throw error;
  }
  const parsed = schema(value);
  return parsed instanceof ArkErrors
    ? context.json(invalidRequest, 400)
    : parsed;
}

/**
 * The signed-in caller's billing routes (C129): send a purchase the store gave the app, restore the ones the
 * store still holds, and read the caller's subscriptions. The service answers with `kind` results and these
 * tables turn each into a status; the store's proof is checked by the service, never trusted here. The staging
 * plan bypass (C150) answers the staging build's phone number with a grant, or `none` everywhere else.
 */
export function createBillingRoutes(
  billing: r<BillingService>,
  bypass: r<PlanBypassService>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/plan-bypass", async (context) => {
    const input = await readBody(context, PlanBypass);
    if (input instanceof Response) return input;
    return context.json(
      await bypass.claim(
        context.get("actor").userId,
        input,
        context.get("requestId"),
        context.req.raw.signal,
      ),
    );
  });
  routes.post("/purchases", async (context) => {
    const input = await readBody(context, SubmitPurchase);
    if (input instanceof Response) return input;
    const result = await billing.submit(
      context.get("actor").userId,
      input,
      context.req.raw.signal,
    );
    return context.json(result, purchaseStatus[result.kind]);
  });
  routes.post("/restore", async (context) => {
    const input = await readBody(context, RestorePurchases);
    if (input instanceof Response) return input;
    const result = await billing.restore(
      context.get("actor").userId,
      input.purchases,
      context.req.raw.signal,
    );
    return context.json(result);
  });
  routes.get("/subscriptions", async (context) => {
    const entries = Object.entries(context.req.queries());
    if (entries.some(([, values]) => values.length !== 1))
      return context.json(invalidRequest, 400);
    const page = SubscriptionsPage(
      Object.fromEntries(entries.map(([key, values]) => [key, values[0]!])),
    );
    if (page instanceof ArkErrors) return context.json(invalidRequest, 400);
    return context.json(await billing.list(context.get("actor").userId, page));
  });
  return routes;
}

/**
 * The stores' webhooks: App Store Server Notifications v2 and Play Real-time Developer Notifications (Pub/Sub
 * push). They carry no session; the service checks each message against the store's own signature or token. A
 * store retries what it is not answered 200 for, so a message that is not ours or changes nothing is answered
 * 200 and only a forged or malformed one is refused.
 */
export function createBillingWebhookRoutes(
  billing: r<BillingService>,
  logger: Logger,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.use(
    "*",
    bodyLimit({
      maxSize: STORE_WEBHOOK_BODY_LIMIT_BYTES,
      onError: (context) => context.json({ kind: "body_too_large" }, 413),
    }),
  );
  function answer(
    context: Context<ApiEnvironment>,
    outcome: NotificationOutcome,
  ) {
    logger.info("billing.webhook", {
      requestId: context.get("requestId"),
      kind: new URL(context.req.url).pathname.split("/").at(-1) ?? "unknown",
      state: outcome,
    });
    return context.json({ kind: outcome }, notificationStatus[outcome]);
  }
  routes.post("/app-store", async (context) => {
    const body = await readBody(context, AppStoreBody);
    if (body instanceof Response) return body;
    return answer(
      context,
      await billing.appStoreNotification(
        body.signedPayload,
        context.req.raw.signal,
      ),
    );
  });
  routes.post("/google-play", async (context) => {
    let body: unknown;
    try {
      body = JSON.parse(await context.req.text());
    } catch (error) {
      if (error instanceof SyntaxError)
        return context.json(invalidRequest, 400);
      throw error;
    }
    return answer(
      context,
      await billing.playNotification(
        context.req.header("authorization"),
        body,
        context.req.raw.signal,
      ),
    );
  });
  return routes;
}
