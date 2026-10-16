import type {
  DoorbellRung,
  InvalidPushRequest,
} from "@common/contracts/http/push";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { RelayEnvironment } from "../app";
import type { Doorbells } from "../doorbell";

const status = {
  rung: 200,
  unauthenticated: 401,
  invalid_request: 400,
} satisfies Record<
  DoorbellRung["kind"] | InvalidPushRequest["kind"],
  ContentfulStatusCode
>;

/**
 * `POST /v2/doorbells`: the API says a user's change feed moved (M4d, C120),
 * so the user's devices get a payload-free doorbell. The API signs the request
 * and names the user in it; there is no body and no query.
 */
export function createDoorbellRoutes(doorbells: r<Doorbells>) {
  const routes = new Hono<RelayEnvironment>();
  routes.post("/", async (context) => {
    const malformed =
      new URL(context.req.url).search !== "" ||
      (await context.req.text()) !== "";
    const result: DoorbellRung | InvalidPushRequest = malformed
      ? { kind: "invalid_request" }
      : await doorbells.ring(
          context.req.header("authorization"),
          context.req.raw.signal,
        );
    return context.json(result, status[result.kind]);
  });
  return routes;
}
