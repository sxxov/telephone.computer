import { createLogger } from "@telephone/platform/logger";
import { errorFields } from "@telephone/platform/errors";
import {
  ChangeChatSelection,
  CreatePaidGroup,
  RegisterIngestDevice,
  RegisterIngestSourceLink,
  RegisterChatBindings,
  ReserveIngest,
  IssueIngestTicket,
  IssueContextTicket,
} from "@telephone/contracts/control";
import {
  CheckIngestActivation,
  RedeemIngestTicket,
  CheckIngestSocket,
  AdmitIngestStage,
  RecordReceivedManifest,
  AdmitFirstOriginal,
  MAX_SOURCE_ORIGINAL_REQUEST_BYTES,
  MAX_SOURCE_ORIGINAL_RESULT_BYTES,
  MAX_RECEIVED_METADATA_BYTES,
  ClaimAdmittedContinuation,
  ClaimAdmittedContinuationResult,
  MAX_ADMITTED_CONTINUATION_BYTES,
  AdmitSavedUploadContinuation,
  AdmitSavedUploadContinuationResult,
} from "@telephone/contracts/ingest";
import {
  ContextSocketIdentity,
  ContextCallIdentity,
  AuthorizeContextCall,
  CloseContext,
} from "@telephone/contracts/context";
import { OpaqueId } from "@telephone/contracts/source";
import {
  ObservedWorkStep,
  ObservedContinuationStep,
  MAX_OBSERVED_STEP_BYTES,
  MAX_OBSERVED_READ_BYTES,
  MAX_OBSERVED_GROUP_MATERIAL_BYTES,
  LookupIngestTerminal,
  ReadCommonSuggestion,
} from "@telephone/contracts/observed-work";
import type { Kysely } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import { GroupService } from "./groups.js";
import { registerIngestDevice } from "./ingest-devices.js";
import { IngestReservationService } from "./ingest-reservations.js";

const logger = createLogger({ service: "control" });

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
  ingest: wr<IngestReservationService>,
): (request: r<Request>) => Promise<Response> {
  return async (request: r<Request>): Promise<Response> => {
    const url = new URL(request.url);
    if (
      url.pathname.startsWith("/internal/ingest/") &&
      request.method === "POST"
    ) {
      const credential = request.headers
        .get("Authorization")
        ?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
      if (request.headers.has("Cookie") || credential === undefined)
        return Response.json({ kind: "not_authorized" }, { status: 403 });
      let body: unknown;
      try {
        body = await readIngestBody(
          request,
          url.pathname === "/internal/ingest/received"
            ? MAX_RECEIVED_METADATA_BYTES
            : url.pathname === "/internal/ingest/source-original"
              ? MAX_SOURCE_ORIGINAL_REQUEST_BYTES
              : url.pathname === "/internal/ingest/continuation"
                ? MAX_ADMITTED_CONTINUATION_BYTES
                : url.pathname.startsWith("/internal/ingest/context-")
                  ? 4096
                  : url.pathname === "/internal/ingest/observed-work"
                    ? MAX_OBSERVED_STEP_BYTES
                    : 32_768,
        );
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: "/internal/ingest",
        });
        return Response.json({ kind: "invalid_payload" }, { status: 400 });
      }
      try {
        if (url.pathname === "/internal/ingest/continuation") {
          const input = AdmitSavedUploadContinuation.assert(body);
          const result = AdmitSavedUploadContinuationResult.assert(
            await ingest.admitSavedUploadContinuation(credential, input),
          );
          return Response.json(result, {
            headers: { "Cache-Control": "no-store" },
          });
        }
        if (url.pathname === "/internal/ingest/observed-work") {
          const input = ObservedWorkStep.or(ObservedContinuationStep).assert(
            body,
          );
          const result = ObservedContinuationStep.allows(input)
            ? await ingest.observedContinuationStep(credential, input)
            : await ingest.observedWorkStep(credential, input);
          const encoded = JSON.stringify(result);
          if (
            Buffer.byteLength(encoded, "utf8") >
            (input.kind === "prior_heads"
              ? 256 * 1024
              : input.kind === "group_material" ||
                  input.kind === "continue_group_material"
                ? MAX_OBSERVED_GROUP_MATERIAL_BYTES
                : MAX_OBSERVED_READ_BYTES)
          )
            return Response.json(
              { kind: "pending" },
              { headers: { "Cache-Control": "no-store" } },
            );
          return new Response(encoded, {
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            },
          });
        }
        if (url.pathname === "/internal/ingest/context-redeem") {
          if (!RedeemIngestTicket.allows(body))
            return Response.json({ kind: "invalid_payload" }, { status: 400 });
          const result = await ingest.redeemContextTicket(
            credential,
            RedeemIngestTicket.assert(body).ticket,
          );
          return Response.json(result, {
            status: result.kind === "context_authorized" ? 200 : 403,
          });
        }
        if (url.pathname === "/internal/ingest/context-socket") {
          if (!ContextSocketIdentity.allows(body))
            return Response.json({ kind: "invalid_payload" }, { status: 400 });
          const input = ContextSocketIdentity.assert(body);
          const result = await ingest.authorizeContextSocket(
            credential,
            input.grantId,
            input.socketId,
          );
          return Response.json(result, {
            status: result.kind === "context_authorized" ? 200 : 403,
          });
        }
        if (url.pathname === "/internal/ingest/context-call") {
          if (!AuthorizeContextCall.allows(body))
            return Response.json({ kind: "invalid_payload" }, { status: 400 });
          const input = AuthorizeContextCall.assert(body);
          const result = await ingest.authorizeContextCall(
            credential,
            input.grantId,
            input.socketId,
            input.callId,
            input.requestEnvelopeBytes,
          );
          return Response.json(result, {
            status: result.kind === "context_call_authorized" ? 200 : 403,
          });
        }
        if (url.pathname === "/internal/ingest/context-recheck") {
          if (!ContextCallIdentity.allows(body))
            return Response.json({ kind: "invalid_payload" }, { status: 400 });
          const input = ContextCallIdentity.assert(body);
          const result = await ingest.recheckContextCall(
            credential,
            input.grantId,
            input.socketId,
            input.callId,
            input.ordinal,
          );
          return Response.json(result, {
            status: result.kind === "context_settled" ? 200 : 403,
          });
        }
        if (url.pathname === "/internal/ingest/context-close") {
          if (!CloseContext.allows(body))
            return Response.json({ kind: "invalid_payload" }, { status: 400 });
          const result = await ingest.closeContext(
            credential,
            CloseContext.assert(body),
          );
          return Response.json(result, {
            status:
              result.kind === "context_closed" ||
              result.kind === "context_call_cancelled"
                ? 200
                : 403,
          });
        }
        if (url.pathname === "/internal/ingest/activation") {
          const input = CheckIngestActivation.assert(body);
          const result = await ingest.checkActivation(
            credential,
            input.reservationId,
            input.workerFence,
          );
          return Response.json(result, {
            status: result.kind === "activation" ? 200 : 403,
          });
        }
        if (url.pathname === "/internal/ingest/redeem") {
          const input = RedeemIngestTicket.assert(body);
          const result = await ingest.redeemTicket(credential, input.ticket);
          return Response.json(result, {
            status: "kind" in result ? 403 : 200,
          });
        }
        if (url.pathname === "/internal/ingest/socket") {
          const input = CheckIngestSocket.assert(body);
          const result = await ingest.authorizeSocket(
            credential,
            input.grantId,
            input.socketId,
          );
          return Response.json(result, {
            status: "kind" in result ? 403 : 200,
          });
        }
        if (url.pathname === "/internal/ingest/received") {
          const result = await ingest.recordReceivedManifest(
            credential,
            RecordReceivedManifest.assert(body),
          );
          return Response.json(result, {
            status:
              result.kind === "recorded" || result.kind === "duplicate"
                ? 200
                : 403,
          });
        }
        if (url.pathname === "/internal/ingest/source-original") {
          if (!AdmitFirstOriginal.allows(body))
            return Response.json({ kind: "invalid_payload" }, { status: 400 });
          const result = await ingest.admitFirstOriginal(
            credential,
            AdmitFirstOriginal.assert(body),
          );
          if (
            Buffer.byteLength(JSON.stringify(result), "utf8") >
            MAX_SOURCE_ORIGINAL_RESULT_BYTES
          )
            return Response.json({ kind: "invalid_payload" }, { status: 403 });
          return Response.json(result, {
            status: "batchId" in result ? 200 : 403,
          });
        }
        if (url.pathname === "/internal/ingest/stage") {
          const input = AdmitIngestStage.assert(body);
          const result = await ingest.authorizeStage(
            credential,
            input.grantId,
            input.socketId,
            input.declaration,
            input.leaseRemainingMs,
          );
          return Response.json(result, {
            status: "kind" in result ? 403 : 200,
          });
        }
        return new Response("Not Found", { status: 404 });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: "/internal/ingest",
        });
        return Response.json(
          { kind: "reservation_unavailable" },
          { status: 409 },
        );
      }
    }
    if (url.pathname.startsWith("/api/auth/")) return auth.handler(request);
    if (!url.pathname.startsWith("/v1/")) {
      return new Response("Not Found", { status: 404 });
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (session === null)
      return Response.json({ error: "unauthorized" }, { status: 401 });
    const actor = session.user.id;

    if (
      (url.pathname === "/v1/ingest/terminals/lookup" ||
        url.pathname === "/v1/groups/suggestions/read") &&
      request.method === "POST"
    ) {
      let body: unknown;
      try {
        body = await readIngestBody(request, 4096);
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      try {
        if (url.pathname === "/v1/ingest/terminals/lookup") {
          const input = LookupIngestTerminal.assert(body);
          const result = await ingest.lookupIngestTerminal(
            actor,
            session.session.id,
            input,
          );
          return Response.json(result, {
            headers: { "Cache-Control": "no-store" },
            status: result.kind === "not_authorized" ? 403 : 200,
          });
        }
        const input = ReadCommonSuggestion.assert(body);
        const result = await ingest.readCommonSuggestion(
          actor,
          session.session.id,
          input,
        );
        return Response.json(result, {
          headers: { "Cache-Control": "no-store" },
          status: result.kind === "not_authorized" ? 403 : 200,
        });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        if (
          url.pathname === "/v1/ingest/terminals/lookup" &&
          LookupIngestTerminal.allows(body)
        )
          return Response.json(
            {
              kind: "unavailable",
              batchId: body.batchId,
              bodySha256: body.bodySha256,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        if (
          url.pathname === "/v1/groups/suggestions/read" &&
          ReadCommonSuggestion.allows(body)
        )
          return Response.json(
            { kind: "unavailable", request: body },
            { headers: { "Cache-Control": "no-store" } },
          );
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
    }

    if (
      url.pathname === "/v1/ingest/reservations" &&
      request.method === "POST"
    ) {
      let input: ReserveIngest;
      try {
        input = ReserveIngest.assert(await readIngestBody(request, 8192));
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      try {
        const result = await ingest.reserve(actor, session.session.id, input);
        if (result.kind === "unauthorized")
          return Response.json({ error: "unauthorized" }, { status: 401 });
        return Response.json(result, {
          status:
            result.kind === "reserved"
              ? 200
              : result.kind === "not_authorized"
                ? 403
                : result.kind === "ingest_pool_exhausted"
                  ? 503
                  : 409,
        });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json(
          { kind: "reservation_unavailable" },
          { status: 503 },
        );
      }
    }
    if (
      url.pathname === "/v1/ingest/continuations/claim" &&
      request.method === "POST"
    ) {
      let input: ClaimAdmittedContinuation;
      try {
        input = ClaimAdmittedContinuation.assert(
          await readIngestBody(request, MAX_ADMITTED_CONTINUATION_BYTES),
        );
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      try {
        const result = ClaimAdmittedContinuationResult.assert(
          await ingest.claimAdmittedContinuation(
            actor,
            session.session.id,
            input,
          ),
        );
        return Response.json(result, {
          headers: { "Cache-Control": "no-store" },
          status: result.kind === "claimed" ? 200 : 409,
        });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json(
          { kind: "reservation_unavailable" },
          { headers: { "Cache-Control": "no-store" }, status: 503 },
        );
      }
    }
    if (url.pathname === "/v1/ingest/tickets" && request.method === "POST") {
      let input: IssueIngestTicket;
      try {
        input = IssueIngestTicket.assert(await readIngestBody(request, 8192));
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      try {
        const result = await ingest.issueTicket(
          actor,
          session.session.id,
          input,
        );
        if (result.kind === "unauthorized")
          return Response.json({ error: "unauthorized" }, { status: 401 });
        return Response.json(result, {
          status:
            result.kind === "ticket"
              ? 200
              : result.kind === "not_authorized"
                ? 403
                : 409,
        });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json(
          { kind: "reservation_unavailable" },
          { status: 503 },
        );
      }
    }

    if (
      url.pathname === "/v1/ingest/context-tickets" &&
      request.method === "POST"
    ) {
      let input: IssueContextTicket;
      try {
        input = IssueContextTicket.assert(await readIngestBody(request, 8192));
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      try {
        const result = await ingest.issueContextTicket(
          actor,
          session.session.id,
          input,
        );
        if (result.kind === "unauthorized")
          return Response.json({ error: "unauthorized" }, { status: 401 });
        return Response.json(result, {
          status:
            result.kind === "ticket"
              ? 200
              : result.kind === "not_authorized"
                ? 403
                : 409,
        });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json(
          { kind: "reservation_unavailable" },
          { status: 503 },
        );
      }
    }
    if (
      url.pathname === "/v1/ingest/context-check" &&
      request.method === "POST"
    ) {
      let input: ContextCallIdentity;
      try {
        input = ContextCallIdentity.assert(await readIngestBody(request, 4096));
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json({ error: "invalid_body" }, { status: 400 });
      }
      try {
        const result = await ingest.checkContextCall(
          actor,
          session.session.id,
          input,
        );
        return Response.json(result, {
          status: result.kind === "context_call_authorized" ? 200 : 403,
        });
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
        return Response.json(
          { kind: "reservation_unavailable" },
          { status: 503 },
        );
      }
    }

    if (url.pathname === "/v1/ingest/devices" && request.method === "POST") {
      let input: RegisterIngestDevice;
      try {
        input = RegisterIngestDevice.assert(
          await readIngestBody(request, 4096),
        );
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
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
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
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
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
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
      } catch (error) {
        logger.error("http.handler_failed", {
          ...errorFields(error),
          route: url.pathname,
        });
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
        } catch (error) {
          logger.error("http.handler_failed", {
            ...errorFields(error),
            route: "/v1/groups/:groupId/selection",
          });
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
