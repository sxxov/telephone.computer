import type { Unauthenticated } from "@common/contracts/http/errors";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import type { Clock } from "@server/common/platform/clock";
import { createMiddleware } from "hono/factory";
import type { ApiEnvironment } from "../app";
import type { AuthSession, ControlAuth } from "./auth";

export type ActorContext = Pick<AuthSession, "userId" | "sessionId"> & {
  deviceId: string | null;
};
export type ActorUser = Pick<AuthSession, "email" | "emailVerified">;

export function actorContext(
  readSession: r<ControlAuth["getSession"]>,
  control: ControlDb,
  clock: Clock,
) {
  const devices = createDeviceQueries(control, clock);
  return createMiddleware<ApiEnvironment>(async (context, next) => {
    const result = await readSession(
      context.req.raw.headers,
      context.req.raw.signal,
    );
    for (const [name, value] of result.headers) {
      if (name !== "set-cookie") context.header(name, value);
    }
    for (const cookie of result.headers.getSetCookie())
      context.header("set-cookie", cookie, { append: true });
    if (result.session === null) {
      const response: Unauthenticated = { kind: "unauthenticated" };
      return context.json(response, 401);
    }
    context.set("actor", {
      userId: result.session.userId,
      sessionId: result.session.sessionId,
      // Any request from a registered device is a sign it is in use.
      deviceId: await devices.resolveActive(
        result.session.userId,
        result.session.sessionId,
        context.req.raw.signal,
      ),
    });
    context.set("actorUser", {
      email: result.session.email,
      emailVerified: result.session.emailVerified,
    });
    await next();
  });
}
