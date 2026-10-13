import {
  RegisterChats,
  type InvalidChatsRequest,
  type RegisterChatsResult,
} from "@common/contracts/http/chats";
import type { ControlDb } from "@server/common/control-db/client";
import { createChatQueries } from "@server/common/control-db/queries/chats";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";

const ChatsAction = type({
  "+": "reject",
  params: { "+": "reject" },
  query: { "+": "reject" },
  body: RegisterChats,
});
const invalidRequest: r<InvalidChatsRequest> = { kind: "invalid_request" };
const status = {
  registered: 200,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<RegisterChatsResult["kind"], ContentfulStatusCode>;

async function chatsInput(context: Context<ApiEnvironment>) {
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const input = ChatsAction({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors ? undefined : input;
}

/**
 * `PUT /v2/chats`: the caller's registered device registers a batch of its
 * chats' identities and learns their chat keys. M3's sync service and the
 * group screen call it before uploading or assigning a chat.
 */
export function createChatsRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const chats = createChatQueries(control, clock);
  const routes = new Hono<ApiEnvironment>();
  routes.put("/", async (context) => {
    const input = await chatsInput(context);
    if (input === undefined) {
      logger.info("chat.register", {
        requestId: context.get("requestId"),
        kind: invalidRequest.kind,
      });
      return context.json(invalidRequest, 400);
    }
    const actor = context.get("actor");
    const result: RegisterChatsResult =
      actor.deviceId === null
        ? { kind: "device_registration_required" }
        : await chats.register(
            {
              userId: actor.userId,
              sessionId: actor.sessionId,
              deviceId: actor.deviceId,
            },
            input.body.chats,
            context.req.raw.signal,
          );
    logger.info("chat.register", {
      requestId: context.get("requestId"),
      kind: result.kind,
      count: input.body.chats.length,
    });
    return context.json(result, status[result.kind]);
  });
  return routes;
}
