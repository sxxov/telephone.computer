import {
  ChangeChatSelection,
  CreatePaidGroup,
  RegisterIngestDevice,
  RegisterIngestSourceLink,
  RegisterChatBindings,
} from "@telephone/contracts/control";
import { OpaqueId } from "@telephone/contracts/source";
import type { Kysely } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import { GroupService } from "./groups.js";
import { registerIngestDevice } from "./ingest-devices.js";

export interface ControlAuthBoundary {
  handler(request: r<Request>): Promise<Response>;
  api: {
    getSession(input: r<{ headers: Headers }>): Promise<{
      user: { id: string; name: string; email: string };
      session: { id: string };
    } | null>;
  };
}

function pageParameters(
  url: r<URL>,
): { limit: number; after: string | null } | null {
  const rawLimit = url.searchParams.get("limit") ?? "50";
  const limit = Number(rawLimit);
  const after = url.searchParams.get("after") ?? null;
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (after !== null && (after.length === 0 || after.length > 1024))
  ) {
    return null;
  }
  return { limit, after };
}

async function readIngestBody(
  request: r<Request>,
  limit: number,
): Promise<unknown> {
  const reader = request.body?.getReader();
  if (reader === undefined) throw new Error("Missing request body");
  let cancelled = false;
  const cancelBody = (): void => {
    cancelled = true;
    void reader.cancel().catch(() => {});
  };
  request.signal.addEventListener("abort", cancelBody, { once: true });
  const deadline = setTimeout(cancelBody, 5000);
  try {
    const bytes = new Uint8Array(limit);
    let length = 0;
    while (true) {
      if (cancelled || request.signal.aborted)
        throw new Error("Request cancelled");
      const part = await reader.read();
      if (part.done) break;
      if (part.value.byteLength > bytes.byteLength - length)
        throw new Error("Body exceeds limit");
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
    if (cancelled || request.signal.aborted)
      throw new Error("Request cancelled");
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, length),
      ),
    );
  } catch (error: unknown) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(deadline);
    request.signal.removeEventListener("abort", cancelBody);
    reader.releaseLock();
  }
}

export function createControlHandler(
  auth: r<ControlAuthBoundary>,
  db: wr<Kysely<ControlSchema>>,
  groups: r<GroupService>,
): (request: r<Request>) => Promise<Response> {
  return async (request: r<Request>): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/auth/")) return auth.handler(request);
    if (!url.pathname.startsWith("/v1/")) {
      return new Response("Not Found", { status: 404 });
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (session === null)
      return Response.json({ error: "unauthorized" }, { status: 401 });
    const actor = session.user.id;

    if (url.pathname === "/v1/ingest/devices" && request.method === "POST") {
      let input: RegisterIngestDevice;
      try {
        input = RegisterIngestDevice.assert(
          await readIngestBody(request, 4096),
        );
      } catch {
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      const result = await registerIngestDevice(
        db,
        actor,
        session.session.id,
        input,
      );
      if (result.kind === "unauthorized")
        return Response.json({ error: "unauthorized" }, { status: 401 });
      return Response.json(result, {
        status: result.kind === "registered" ? 200 : 409,
      });
    }

    if (
      url.pathname === "/v1/ingest/source-links" &&
      request.method === "POST"
    ) {
      let input: RegisterIngestSourceLink;
      try {
        input = RegisterIngestSourceLink.assert(
          await readIngestBody(request, 8192),
        );
      } catch {
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      const result = await groups.registerSourceLink(
        actor,
        session.session.id,
        input,
      );
      if (result.kind === "unauthorized")
        return Response.json({ error: "unauthorized" }, { status: 401 });
      return Response.json(result, {
        status:
          result.kind === "registered"
            ? 200
            : result.kind === "not_authorized"
              ? 403
              : 409,
      });
    }

    if (url.pathname === "/v1/me" && request.method === "GET") {
      return Response.json({
        id: actor,
        name: session.user.name,
        email: session.user.email,
      });
    }
    if (url.pathname === "/v1/groups" && request.method === "GET") {
      const page = pageParameters(url);
      if (page === null)
        return Response.json({ error: "invalid_page" }, { status: 400 });
      let query = db
        .selectFrom("memberships as membership")
        .innerJoin(
          "paid_groups as paid_group",
          "paid_group.id",
          "membership.group_id",
        )
        .innerJoin(
          "group_entitlements as entitlement",
          "entitlement.group_id",
          "paid_group.id",
        )
        .select([
          "paid_group.id",
          "paid_group.name",
          "paid_group.status",
          "membership.role",
          "paid_group.access_revision",
        ])
        .where("membership.tenant_id", "=", actor)
        .where("membership.active", "=", 1)
        .where("entitlement.active", "=", 1);
      if (page.after !== null)
        query = query.where("paid_group.id", ">", page.after);
      const rows = await query
        .orderBy("paid_group.id")
        .limit(page.limit + 1)
        .execute();
      const items = rows.slice(0, page.limit);
      return Response.json({
        items,
        next: rows.length > page.limit ? items.at(-1)?.id : null,
      });
    }
    if (url.pathname === "/v1/groups" && request.method === "POST") {
      let input: CreatePaidGroup;
      try {
        input = CreatePaidGroup.assert(await request.json());
      } catch {
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      const result = await groups.createPaidGroup(actor, input);
      const status =
        result.kind === "created"
          ? 201
          : result.kind === "existing"
            ? 200
            : result.kind === "entitlement_required"
              ? 403
              : 409;
      return Response.json(result, { status });
    }
    if (url.pathname === "/v1/me/chat-bindings" && request.method === "POST") {
      let input: RegisterChatBindings;
      try {
        input = RegisterChatBindings.assert(await request.json());
      } catch {
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      const result = await groups.registerBindings(actor, input);
      return Response.json(
        { kind: result },
        {
          status: result === "registered" ? 200 : 403,
        },
      );
    }
    const selectionPath = /^\/v1\/groups\/([^/]+)\/selection$/.exec(
      url.pathname,
    );
    if (selectionPath !== null) {
      const groupId = selectionPath[1];
      if (groupId === undefined || !OpaqueId.allows(groupId)) {
        return Response.json({ error: "invalid_group" }, { status: 400 });
      }
      if (request.method === "GET") {
        const page = pageParameters(url);
        if (
          page === null ||
          (page.after !== null && !OpaqueId.allows(page.after))
        )
          return Response.json({ error: "invalid_page" }, { status: 400 });
        const ruleQuery = db
          .selectFrom("chat_selection_rules as rule")
          .innerJoin(
            "paid_groups as paid_group",
            "paid_group.id",
            "rule.group_id",
          )
          .innerJoin(
            "group_entitlements as entitlement",
            "entitlement.group_id",
            "rule.group_id",
          )
          .innerJoin(
            "memberships as membership",
            "membership.group_id",
            "rule.group_id",
          )
          .select(["rule.mode", "rule.revision", "paid_group.access_revision"])
          .where("rule.group_id", "=", groupId)
          .where("rule.owner_tenant_id", "=", actor)
          .where("membership.tenant_id", "=", actor)
          .where("membership.active", "=", 1)
          .where("entitlement.active", "=", 1)
          .where("paid_group.status", "in", ["provisioning", "active"]);
        const rule = await ruleQuery.executeTakeFirst();
        if (rule === undefined)
          return Response.json({ error: "forbidden" }, { status: 403 });
        let query = db
          .selectFrom("chat_assignments as assignment")
          .innerJoin(
            "owner_chat_bindings as chat",
            "chat.chat_key",
            "assignment.chat_key",
          )
          .select([
            "assignment.id as assignment_id",
            "assignment.chat_key",
            "assignment.active",
            "chat.network",
            "chat.account_id",
            "chat.realm_id",
            "chat.conversation_id",
          ])
          .where("assignment.group_id", "=", groupId)
          .where("assignment.owner_tenant_id", "=", actor)
          .where("chat.owner_tenant_id", "=", actor);
        if (page.after !== null)
          query = query.where("assignment.id", ">", page.after);
        const rows = await query
          .orderBy("assignment.id")
          .limit(page.limit + 1)
          .execute();
        const currentRule = await ruleQuery.executeTakeFirst();
        if (
          currentRule === undefined ||
          currentRule.revision !== rule.revision ||
          currentRule.access_revision !== rule.access_revision
        ) {
          return Response.json({ error: "access_changed" }, { status: 409 });
        }
        const selected = rows.slice(0, page.limit);
        const items = selected.map((row: r<(typeof selected)[number]>) => ({
          chat_key: row.chat_key,
          active: row.active,
          network: row.network,
          account_id: row.account_id,
          realm_id: row.realm_id,
          conversation_id: row.conversation_id,
        }));
        return Response.json({
          mode: rule.mode,
          revision: rule.revision,
          access_revision: rule.access_revision,
          items,
          next:
            rows.length > page.limit
              ? (selected.at(-1)?.assignment_id ?? null)
              : null,
        });
      }
      if (request.method === "PATCH") {
        let input: ChangeChatSelection;
        try {
          input = ChangeChatSelection.assert(await request.json());
        } catch {
          return Response.json({ error: "invalid_body" }, { status: 400 });
        }
        const result = await groups.changeSelection(actor, groupId, input);
        const status =
          result.kind === "not_authorized"
            ? 403
            : result.kind === "operation_conflict" ||
                result.kind === "revision_conflict"
              ? 409
              : result.kind === "unknown_chat" ||
                  result.kind === "invalid_selection"
                ? 400
                : 200;
        return Response.json(result, { status });
      }
    }
    return new Response("Not Found", { status: 404 });
  };
}
