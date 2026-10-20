import {
  UpdateMe,
  type InvalidMeRequest,
  type Me,
} from "@common/contracts/http/me";
import type { Unauthenticated } from "@common/contracts/http/errors";
import type { ControlDb } from "@server/common/control-db/client";
import { createProfileQueries } from "@server/common/control-db/queries/profile";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors } from "arktype";
import { Hono } from "hono";
import type { ApiEnvironment } from "../app";

const invalidRequest: InvalidMeRequest = { kind: "invalid_request" };

/** `GET /v2/me` and `PATCH /v2/me`: who is signed in, and the name they go by. */
export function createMeRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const profile = createProfileQueries(control, clock);
  const routes = new Hono<ApiEnvironment>();
  // The name and the linked providers are read together, not one after the other.
  const read = async (
    userId: string,
    user: r<{ email: string; emailVerified: boolean }>,
  ): Promise<Me> => {
    const [name, providers] = await Promise.all([
      profile.name(userId),
      profile.providers(userId),
    ]);
    return {
      userId,
      email: user.email,
      emailVerified: user.emailVerified,
      name,
      providers,
    };
  };
  routes.get("/me", async (context) => {
    const actor = context.get("actor");
    const user = context.get("actorUser");
    return context.json(await read(actor.userId, user));
  });
  routes.patch("/me", async (context) => {
    const actor = context.get("actor");
    const user = context.get("actorUser");
    const text = await context.req.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      logger.info("me.update", {
        requestId: context.get("requestId"),
        kind: "invalid_request",
      });
      return context.json(invalidRequest, 400);
    }
    const input = UpdateMe(body);
    if (input instanceof ArkErrors) {
      logger.info("me.update", {
        requestId: context.get("requestId"),
        kind: "invalid_request",
      });
      return context.json(invalidRequest, 400);
    }
    if (
      !(await profile.rename(actor.userId, input.name, context.req.raw.signal))
    ) {
      const gone: Unauthenticated = { kind: "unauthenticated" };
      return context.json(gone, 401);
    }
    logger.info("me.update", {
      requestId: context.get("requestId"),
      kind: "updated",
    });
    return context.json(await read(actor.userId, user));
  });
  return routes;
}
