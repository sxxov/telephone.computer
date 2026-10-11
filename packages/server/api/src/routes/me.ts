import type { Me } from "@common/contracts/http/me";
import { Hono } from "hono";
import type { ApiEnvironment } from "../app";

export function createMeRoutes() {
  const routes = new Hono<ApiEnvironment>();
  routes.get("/me", (context) => {
    const actor = context.get("actor");
    const user = context.get("actorUser");
    const response: Me = {
      userId: actor.userId,
      email: user.email,
      emailVerified: user.emailVerified,
    };
    return context.json(response);
  });
  return routes;
}
