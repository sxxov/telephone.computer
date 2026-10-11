import {
  AssignmentParams,
  EmptyGroupAction,
  GroupParams,
  SelectionPage,
  SetSelectionMode,
  type AssignmentChangeResult,
  type ReadSelectionResult,
} from "@common/contracts/http/groups";
import type { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import type { createLogger } from "@server/common/platform/logger";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import {
  groupBody,
  groupInput,
  groupPage,
  groupResult,
} from "./groups-validation";

type AssignmentQueries = ReturnType<typeof createAssignmentQueries>;
const selectionStatus = {
  selection: 200,
  not_authorized: 403,
  conflict: 409,
} satisfies Record<ReadSelectionResult["kind"], ContentfulStatusCode>;
const assignmentStatus = {
  changed: 200,
  existing: 200,
  not_authorized: 403,
  unknown_chat: 400,
  conflict: 409,
} satisfies Record<AssignmentChangeResult["kind"], ContentfulStatusCode>;

class GroupSelection {
  readonly #queries: r<AssignmentQueries>;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(
    queries: r<AssignmentQueries>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#queries = queries;
    this.#logger = logger;
  }

  async read(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      GroupParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const page = groupPage(context, this.#logger, SelectionPage);
    if (page instanceof Response) return page;
    const result = await this.#queries.readSelection(
      context.get("actor").userId,
      path.groupId,
      page,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      selectionStatus[result.kind],
    );
  }

  async mode(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      GroupParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const input = await groupBody(context, this.#logger, SetSelectionMode);
    if (input instanceof Response) return input;
    const result = await this.#queries.setSelectionMode(
      context.get("actor").userId,
      path.groupId,
      input,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      assignmentStatus[result.kind],
    );
  }

  async assign(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      AssignmentParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, this.#logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await this.#queries.assignChat(
      context.get("actor").userId,
      path.groupId,
      path.chatKey,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      assignmentStatus[result.kind],
    );
  }

  async unassign(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      AssignmentParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, this.#logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await this.#queries.unassignChat(
      context.get("actor").userId,
      path.groupId,
      path.chatKey,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      assignmentStatus[result.kind],
    );
  }
}

export function createGroupSelectionRoutes(
  queries: r<AssignmentQueries>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const selection = new GroupSelection(queries, logger);
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:groupId/selection", selection.read.bind(selection));
  routes.patch("/:groupId/selection", selection.mode.bind(selection));
  routes.put(
    "/:groupId/assignments/:chatKey",
    selection.assign.bind(selection),
  );
  routes.delete(
    "/:groupId/assignments/:chatKey",
    selection.unassign.bind(selection),
  );
  return routes;
}
