import {
  ChangeMemberRole,
  EmptyGroupAction,
  GroupParams,
  InvitationParams,
  InviteMember,
  JoinGroup,
  MemberParams,
  MembersPage,
  type InviteMemberResult,
  type JoinGroupResult,
  type ListMembersResult,
  type MembershipChangeResult,
  type RevokeInviteResult,
} from "@common/contracts/http/groups";
import type { createGroupQueries } from "@server/common/control-db/queries/groups";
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

type MemberQueries = Pick<
  ReturnType<typeof createGroupQueries>,
  | "invite"
  | "join"
  | "revokeInvite"
  | "listMembers"
  | "leave"
  | "removeMember"
  | "setRole"
>;
const listStatus = {
  members: 200,
  not_authorized: 403,
  access_changed: 409,
} satisfies Record<ListMembersResult["kind"], ContentfulStatusCode>;
// A full Space (`seat_limit`, C134) is a refusal until the owner makes room or upgrades, so 403, as an unpaid Space is.
const inviteStatus = {
  invited: 201,
  not_authorized: 403,
  seat_limit: 403,
} satisfies Record<InviteMemberResult["kind"], ContentfulStatusCode>;
const joinStatus = {
  joined: 200,
  existing: 200,
  invalid_invitation: 403,
  capacity_exhausted: 503,
  seat_limit: 403,
} satisfies Record<JoinGroupResult["kind"], ContentfulStatusCode>;
const revokeStatus = {
  revoked: 200,
  existing: 200,
  not_authorized: 403,
} satisfies Record<RevokeInviteResult["kind"], ContentfulStatusCode>;
const memberStatus = {
  changed: 200,
  existing: 200,
  not_authorized: 403,
} satisfies Record<MembershipChangeResult["kind"], ContentfulStatusCode>;

class GroupMembers {
  readonly #queries: r<MemberQueries>;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #capacityRetryAfterSeconds: number;

  constructor(
    queries: r<MemberQueries>,
    logger: r<ReturnType<typeof createLogger>>,
    capacityRetryAfterSeconds: number,
  ) {
    this.#queries = queries;
    this.#logger = logger;
    this.#capacityRetryAfterSeconds = capacityRetryAfterSeconds;
  }

  async invite(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      GroupParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const input = await groupBody(context, this.#logger, InviteMember);
    if (input instanceof Response) return input;
    const result = await this.#queries.invite(
      context.get("actor").userId,
      path.groupId,
      input,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      inviteStatus[result.kind],
    );
  }

  async join(context: Context<ApiEnvironment>): Promise<Response> {
    const input = await groupBody(context, this.#logger, JoinGroup);
    if (input instanceof Response) return input;
    const result = await this.#queries.join(
      context.get("actor").userId,
      context.get("actorUser"),
      input,
      context.req.raw.signal,
    );
    if (result.kind === "capacity_exhausted")
      context.header("Retry-After", String(this.#capacityRetryAfterSeconds));
    return groupResult(
      context,
      this.#logger,
      result,
      joinStatus[result.kind],
      "groupId" in result ? result.groupId : undefined,
    );
  }

  async revoke(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      InvitationParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, this.#logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await this.#queries.revokeInvite(
      context.get("actor").userId,
      path.groupId,
      path.invitationId,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      revokeStatus[result.kind],
    );
  }

  async list(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      GroupParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const page = groupPage(context, this.#logger, MembersPage);
    if (page instanceof Response) return page;
    const result = await this.#queries.listMembers(
      context.get("actor").userId,
      path.groupId,
      page,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      listStatus[result.kind],
      path.groupId,
    );
  }

  async leave(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      GroupParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, this.#logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await this.#queries.leave(
      context.get("actor").userId,
      path.groupId,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      memberStatus[result.kind],
    );
  }

  async remove(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      MemberParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, this.#logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await this.#queries.removeMember(
      context.get("actor").userId,
      path.groupId,
      path.memberTenantId,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      memberStatus[result.kind],
    );
  }

  async role(context: Context<ApiEnvironment>): Promise<Response> {
    const path = groupInput(
      context,
      this.#logger,
      MemberParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const input = await groupBody(context, this.#logger, ChangeMemberRole);
    if (input instanceof Response) return input;
    const result = await this.#queries.setRole(
      context.get("actor").userId,
      path.groupId,
      { memberTenantId: path.memberTenantId, role: input.role },
      context.req.raw.signal,
    );
    return groupResult(
      context,
      this.#logger,
      result,
      memberStatus[result.kind],
    );
  }
}

export function createGroupMemberRoutes(
  queries: r<MemberQueries>,
  logger: r<ReturnType<typeof createLogger>>,
  capacityRetryAfterSeconds: number,
) {
  const members = new GroupMembers(queries, logger, capacityRetryAfterSeconds);
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:groupId/invitations", members.invite.bind(members));
  routes.post("/join", members.join.bind(members));
  routes.delete(
    "/:groupId/invitations/:invitationId",
    members.revoke.bind(members),
  );
  routes.get("/:groupId/members", members.list.bind(members));
  routes.post("/:groupId/leave", members.leave.bind(members));
  routes.delete(
    "/:groupId/members/:memberTenantId",
    members.remove.bind(members),
  );
  routes.patch("/:groupId/members/:memberTenantId", members.role.bind(members));
  return routes;
}
