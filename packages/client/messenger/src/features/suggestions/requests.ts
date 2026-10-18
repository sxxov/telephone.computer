import type { RefineSuggestion } from "@common/contracts/http/refine";
import { ReadSuggestionResult } from "@common/contracts/http/suggestions";
import { ChatKey } from "@common/contracts/primitives";
import { HexSha256 } from "@common/contracts/upload";
import type { ApiClient } from "../../api/client";
import { route, routes } from "../../api/routes";
import { GroupSessionError } from "../groups/requests";
import { groupPath, searchParams } from "../groups/routes";

/** One replyable message of the open chat, as its suggestion slot reads it. */
export type SuggestionTarget = {
  readonly targetKey: string;
  readonly messageId: string;
  /** When it was sent, as the replyable listing gives it. */
  readonly sentAt: string;
  /** Its local observation sequence. */
  readonly sequence: string;
};

/** One memory a suggestion was generated from: whose it is, and its id (the Sources sheet reads it). */
export type SuggestionSource = {
  readonly ownerId: string;
  readonly memoryId: string;
};

/**
 * One suggested reply with the memories it was generated from (M14): how many
 * the model read as context, and the first few. The model does not say which
 * an option drew on, so the options of one suggestion share the set.
 */
export type SuggestionOption = {
  readonly text: string;
  readonly sources: {
    readonly total: number;
    readonly memories: readonly SuggestionSource[];
  };
};

/**
 * A group's common options for one target (C42, C104), or why there are
 * none yet; `unsupported` is a kind a newer API added (AP-11).
 */
export type SuggestionRead =
  | { kind: "ready"; options: readonly SuggestionOption[] }
  | { kind: "pending"; jobId: string }
  | {
      kind:
        | Exclude<ReadSuggestionResult["kind"], "ready" | "pending">
        | "unsupported";
    };

/** A request's sequence parameter: the suggestion route takes up to 16 digits. */
const SEQUENCE = /^[1-9][0-9]{0,15}$/;

function suggestionRoute(
  groupId: string,
  chatKey: string,
  target: r<SuggestionTarget>,
) {
  return route(
    "GET",
    `${groupPath(groupId)}/suggestions/${HexSha256.assert(target.targetKey)}${searchParams(
      {
        chatKey: ChatKey.assert(chatKey),
        sentAt: target.sentAt,
        sequence: SEQUENCE.test(target.sequence) ? target.sequence : undefined,
      },
    )}`,
    null,
    ReadSuggestionResult,
  );
}

/**
 * Reads one target's options for a group (P3-06); `chatKey` is the caller's
 * chat where the target shows. Only the declared fields are kept (target §8).
 */
export async function readSuggestion(
  client: ApiClient,
  groupId: string,
  chatKey: string,
  target: r<SuggestionTarget>,
  signal?: AbortSignal,
): Promise<SuggestionRead> {
  const result = await client.call(
    suggestionRoute(groupId, chatKey, target),
    undefined,
    signal,
  );
  if (result.kind === "unsupported") return { kind: "unsupported" };
  if (result.kind !== "response") throw new GroupSessionError(result.kind);
  const body = result.body;
  if (body.kind === "ready")
    return {
      kind: "ready",
      options: body.options.map((option): SuggestionOption => ({
        text: option.text,
        sources: {
          total: option.sources.total,
          memories: option.sources.memories.map(
            (memory: r<SuggestionSource>) => ({
              ownerId: memory.ownerId,
              memoryId: memory.memoryId,
            }),
          ),
        },
      })),
    };
  return body.kind === "pending"
    ? { kind: "pending", jobId: body.jobId }
    : { kind: body.kind };
}

/** Why the API did not enqueue a refinement, or the job it enqueued. */
export type RefineAnswer =
  | { kind: "enqueued"; jobId: string }
  | {
      kind:
        | "not_authorized"
        | "not_replyable"
        | "unknown_chat"
        | "device_registration_required"
        | "capacity_exhausted"
        | "unsupported";
    };

/**
 * Asks for a `refine` job (P3-07): content-free; the draft goes only to the
 * job's worker. The signal aborts the request when a newer ask replaces it.
 */
export async function requestRefinement(
  client: ApiClient,
  request: r<RefineSuggestion>,
  signal?: AbortSignal,
): Promise<RefineAnswer> {
  const result = await client.call(routes.refine, request, signal);
  if (result.kind === "unsupported") return { kind: "unsupported" };
  if (result.kind !== "response") throw new GroupSessionError(result.kind);
  const body = result.body;
  return body.kind === "enqueued"
    ? { kind: "enqueued", jobId: body.jobId }
    : { kind: body.kind };
}
