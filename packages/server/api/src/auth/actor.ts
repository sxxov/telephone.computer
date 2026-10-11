import type { Unauthenticated } from "@common/contracts/http/errors";
import { createMiddleware } from "hono/factory";
import type { ApiEnvironment } from "../app";
import type { AuthSession, ControlAuth } from "./auth";

export type ActorContext = Pick<AuthSession, "userId" | "sessionId">;
export type ActorUser = Pick<AuthSession, "email" | "emailVerified">;

export function actorContext(readSession: r<ControlAuth["getSession"]>) {
  return createMiddleware<ApiEnvironment>(async (context, next) => {
    const result = await readSession(context.req.raw.headers);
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
    });
    context.set("actorUser", {
      email: result.session.email,
      emailVerified: result.session.emailVerified,
    });
    await next();
  });
}
