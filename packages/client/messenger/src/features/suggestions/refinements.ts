import type { RefineSuggestion } from "@common/contracts/http/refine";
import type {
  JobStreamState,
  ReadJobStreamRequest,
  StreamJobRequest,
} from "@common/contracts/native/jobs";
import type { CanonicalChatRef } from "@common/contracts/source";
import {
  MAX_REFINE_DRAFT_LENGTH,
  MAX_REFINE_INSTRUCTION_LENGTH,
} from "@common/contracts/limits";
import { refinedFill } from "@common/contracts/ws/refine";
import { draftKey, type DraftStore, type DraftTicket } from "../../data/drafts";
import type { ReadConnection } from "../../native/read-model";
import type { RefineAnswer, SuggestionTarget } from "./requests";

/** One press of the magic wand, as the composer shows it. */
export type RefinementState =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "running" }
  /** The revision filled the composer. */
  | { kind: "filled" }
  /** The draft changed meanwhile, so the revision was discarded (U06). */
  | { kind: "stale" }
  | { kind: "failed"; reason: string };

export type RefinementDeps = {
  request(body: r<RefineSuggestion>): Promise<RefineAnswer>;
  stream(request: r<StreamJobRequest>): Promise<JobStreamState>;
  read(request: r<ReadJobStreamRequest>): Promise<JobStreamState>;
  onError(error: unknown): void;
};

export type RefinementInput = {
  owner: string;
  chat: CanonicalChatRef;
  connection: ReadConnection;
  /** The read model's key of the chat, as the API names it. */
  chatKey: string;
  target: SuggestionTarget;
  instruction: string;
};

type Run = {
  state: RefinementState;
  ticket: DraftTicket | null;
  job: ReadJobStreamRequest | null;
};

type Drafts = r<
  Pick<DraftStore, "beginRefinement" | "read" | "applyRefinement">
>;

const IDLE: RefinementState = { kind: "idle" };

/** What a refusal or a failed stream tells the person. */
function reasonOf(code: string | null): string {
  switch (code ?? "") {
    case "no_group":
      return "Open this chat in a paid group to refine.";
    case "empty":
      return "Write a draft or say what to write.";
    case "too_long":
      return "This draft is too long to refine.";
    case "not_authorized":
      return "This chat is not shared with this group.";
    case "not_replyable":
      return "This message cannot be refined for.";
    case "unknown_chat":
    case "device_registration_required":
    case "stopped":
      return "This phone is still syncing. Try again";
    default:
      return "The draft could not be refined. Try again";
  }
}

/** Why a press of the wand is not sent at all; null when it can be. */
function refusal(
  ticket: r<DraftTicket> | null,
  text: string,
  instruction: string,
): string | null {
  if (ticket === null) return "no_group";
  if (text.trim() === "" && instruction.trim() === "") return "empty";
  // The bridge refuses a longer draft, so the API is not asked for a job it could not get.
  return text.length > MAX_REFINE_DRAFT_LENGTH ||
    instruction.length > MAX_REFINE_INSTRUCTION_LENGTH
    ? "too_long"
    : null;
}

/**
 * The magic wand of each chat's composer (P3-07, target §4.2): asks the API
 * for a `refine` job, has the sync service stream the target and the draft
 * to it, and fills the composer with the revision only while the draft is
 * still the revision it was asked for (`refinedFill`, then the draft
 * store's own check), so newer typing is never overwritten. It keeps no
 * text: the draft stays in the draft store, the revision in the sync
 * service until it is read once.
 */
export class Refinements {
  readonly #drafts: Drafts;
  readonly #deps: r<RefinementDeps>;
  readonly #runs = new Map<string, Run>();
  readonly #listeners = new Set<() => void>();

  constructor(drafts: Drafts, deps: r<RefinementDeps>) {
    this.#drafts = drafts;
    this.#deps = deps;
  }

  subscribe(listener: r<() => void>): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  state(owner: string, chat: r<CanonicalChatRef>): RefinementState {
    return this.#runs.get(draftKey(owner, chat))?.state ?? IDLE;
  }

  #set(key: string, run: wr<Run>, state: r<RefinementState>): void {
    run.state = state;
    this.#runs.set(key, run);
    for (const listener of this.#listeners) listener();
  }

  /** Clears an ended refinement's message. */
  dismiss(owner: string, chat: r<CanonicalChatRef>): void {
    const key = draftKey(owner, chat);
    const run = this.#runs.get(key);
    if (
      run?.state.kind !== "filled" &&
      run?.state.kind !== "stale" &&
      run?.state.kind !== "failed"
    )
      return;
    this.#runs.delete(key);
    for (const listener of this.#listeners) listener();
  }

  /** One press of the wand for the composer's draft and a target. */
  async start(input: r<RefinementInput>): Promise<void> {
    const key = draftKey(input.owner, input.chat);
    const current = this.#runs.get(key)?.state.kind;
    if (current === "asking" || current === "running") return;
    const run: Run = { state: IDLE, ticket: null, job: null };
    const ticket = this.#drafts.beginRefinement(input.owner, input.chat);
    const draft = this.#drafts.read(input.owner, input.chat);
    const refused = refusal(ticket, draft.text, input.instruction);
    if (ticket === null || refused !== null) {
      this.#set(key, run, { kind: "failed", reason: reasonOf(refused) });
      return;
    }
    run.ticket = ticket;
    this.#set(key, run, { kind: "asking" });
    try {
      const answer = await this.#deps.request({
        groupId: ticket.groupId,
        chatKey: input.chatKey,
        targetKey: input.target.targetKey,
        draftRevision: ticket.draftRevision,
      });
      if (answer.kind !== "enqueued") {
        this.#set(key, run, { kind: "failed", reason: reasonOf(answer.kind) });
        return;
      }
      const handle = {
        network: input.connection.network,
        connectionId: input.connection.connectionId,
        generation: input.connection.generation,
        jobId: answer.jobId,
      };
      run.job = handle;
      const stream = await this.#deps.stream({
        ...handle,
        kind: "refine",
        accountId: input.chat.accountId,
        conversationId: input.chat.conversationId,
        targetMessageId: input.target.messageId,
        draft: {
          draftRevision: ticket.draftRevision,
          text: draft.text,
          instruction: input.instruction,
        },
      });
      this.#settle(key, run, stream);
    } catch (error) {
      this.#deps.onError(error);
      this.#set(key, run, { kind: "failed", reason: reasonOf(null) });
    }
  }

  /** Reads every running refinement's stream again, after a sync status hint. */
  async check(): Promise<void> {
    await Promise.all(
      [...this.#runs.keys()].map((key: string) => this.#recheck(key)),
    );
  }

  async #recheck(key: string): Promise<void> {
    const run = this.#runs.get(key);
    if (run?.state.kind !== "running" || run.job === null) return;
    try {
      this.#settle(key, run, await this.#deps.read(run.job));
    } catch (error) {
      this.#deps.onError(error);
    }
  }

  /** Applies a stream's state once: only a running refinement settles. */
  #settle(key: string, run: wr<Run>, stream: r<JobStreamState>): void {
    if (this.#runs.get(key) !== run || run.ticket === null) return;
    if (run.state.kind !== "asking" && run.state.kind !== "running") return;
    switch (stream.state) {
      case "streaming":
        if (run.state.kind === "asking")
          this.#set(key, run, { kind: "running" });
        return;
      case "done": {
        const fill =
          stream.refined === null
            ? { kind: "stale" as const }
            : refinedFill(
                { kind: "refined", ...stream.refined },
                run.ticket.draftRevision,
              );
        const filled =
          fill.kind === "fill"
            ? this.#drafts.applyRefinement(run.ticket, fill.text)
            : null;
        this.#set(key, run, { kind: filled === null ? "stale" : "filled" });
        return;
      }
      case "failed":
      case "unknown":
        this.#set(key, run, { kind: "failed", reason: reasonOf(stream.code) });
    }
  }
}
