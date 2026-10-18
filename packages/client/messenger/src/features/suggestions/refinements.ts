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
import type { Timers } from "../../timers";
import type { ReadConnection } from "../../native/read-model";
import type { RefineAnswer, SuggestionTarget } from "./requests";

/**
 * The reply sheet's Ask field for one chat's draft (C137): the latest answer,
 * and what is happening now. `waiting` is the pause after a keystroke,
 * `asking` an ask that is out (the request, then its job), `failed` an ask
 * that did not answer, with the reason in words. A newer ask keeps the last
 * answer on screen until its own arrives.
 */
export type AskState = {
  /** One reply written to the ask; null before the first, and once the field is emptied. */
  readonly answer: string | null;
  readonly status: "idle" | "waiting" | "asking" | "failed";
  readonly reason: string | null;
};

export type RefinementDeps = {
  /** Asks for the job; the signal aborts it when a newer ask replaces this one. */
  request(
    body: r<RefineSuggestion>,
    signal: AbortSignal,
  ): Promise<RefineAnswer>;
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

/** One ask that went out: what aborts it, the draft it was asked about, and its job once there is one. */
type Run = {
  readonly controller: AbortController;
  ticket: DraftTicket | null;
  job: ReadJobStreamRequest | null;
};

/** One chat's draft: its state, the ask out for it, and the pause timer before the next. */
type Entry = {
  state: AskState;
  run: Run | null;
  cancelPause: (() => void) | null;
};

type Drafts = r<Pick<DraftStore, "beginRefinement" | "read">>;

const IDLE: AskState = { answer: null, status: "idle", reason: null };

/** What a refusal or a failed stream tells the person. */
function reasonOf(code: string | null): string {
  switch (code ?? "") {
    case "no_group":
      return "Open this chat in a Space to ask.";
    case "empty":
      return "Say what to write.";
    case "too_long":
      return "This draft is too long to ask about.";
    case "not_authorized":
      return "This chat is not shared with this Space.";
    case "not_replyable":
      return "This message no longer needs a reply.";
    case "unknown_chat":
    case "device_registration_required":
    case "stopped":
      return "This phone is still syncing. Try again";
    default:
      return "No answer came. Try again";
  }
}

/** Why an ask is not sent at all; null when it can be. */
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
 * The reply sheet's Ask field for each chat's draft (C137, P3-07's refine
 * request): once the person pauses typing for `pauseMs`, it asks the API for
 * a `refine` job about the composer's draft with what they typed, has the
 * sync service stream the target and the draft to it, and holds the reply it
 * writes as an answer the sheet lists with the suggestions. It never fills
 * the composer itself. A newer ask cancels the one before (its request is
 * aborted and its job's answer is dropped), so at most one ask is waited on;
 * an emptied field drops the answer. It keeps no text but the answer: the
 * draft stays in the draft store.
 */
export class Refinements {
  readonly #drafts: Drafts;
  readonly #deps: r<RefinementDeps>;
  readonly #timers: r<Timers>;
  readonly #pauseMs: number;
  readonly #entries = new Map<string, Entry>();
  readonly #listeners = new Set<() => void>();

  constructor(
    drafts: Drafts,
    deps: r<RefinementDeps>,
    timers: r<Timers>,
    pauseMs: number,
  ) {
    this.#drafts = drafts;
    this.#deps = deps;
    this.#timers = timers;
    this.#pauseMs = pauseMs;
  }

  subscribe(listener: r<() => void>): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  state(owner: string, chat: r<CanonicalChatRef>): AskState {
    return this.#entries.get(draftKey(owner, chat))?.state ?? IDLE;
  }

  #entry(key: string): wr<Entry> {
    const known = this.#entries.get(key);
    if (known !== undefined) return known;
    const created: Entry = { state: IDLE, run: null, cancelPause: null };
    this.#entries.set(key, created);
    return created;
  }

  #set(entry: wr<Entry>, state: r<AskState>): void {
    entry.state = state;
    for (const listener of this.#listeners) listener();
  }

  /** Stops what is pending for a draft: the pause timer, and the ask that is out. */
  #cancel(entry: wr<Entry>): void {
    entry.cancelPause?.();
    entry.cancelPause = null;
    entry.run?.controller.abort();
    entry.run = null;
  }

  /** The field's text changed: the ask goes out once the person pauses; an emptied field drops the answer. */
  ask(input: r<RefinementInput>): void {
    const key = draftKey(input.owner, input.chat);
    const entry = this.#entry(key);
    this.#cancel(entry);
    if (input.instruction.trim() === "") {
      this.#set(entry, IDLE);
      return;
    }
    this.#set(entry, { ...entry.state, status: "waiting", reason: null });
    entry.cancelPause = this.#timers.after(this.#pauseMs, () => {
      entry.cancelPause = null;
      void this.#start(entry, input);
    });
  }

  /** Asks at once (the keyboard's return key), without waiting for the pause. */
  now(input: r<RefinementInput>): void {
    const entry = this.#entry(draftKey(input.owner, input.chat));
    this.#cancel(entry);
    if (input.instruction.trim() === "") this.#set(entry, IDLE);
    else void this.#start(entry, input);
  }

  /** Ends the asking for a draft: nothing pending, nothing out, no answer (the sheet went). */
  clear(owner: string, chat: r<CanonicalChatRef>): void {
    const key = draftKey(owner, chat);
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    this.#cancel(entry);
    this.#entries.delete(key);
    for (const listener of this.#listeners) listener();
  }

  async #start(entry: wr<Entry>, input: r<RefinementInput>): Promise<void> {
    this.#cancel(entry);
    const run: Run = {
      controller: new AbortController(),
      ticket: null,
      job: null,
    };
    entry.run = run;
    const ticket = this.#drafts.beginRefinement(input.owner, input.chat);
    const draft = this.#drafts.read(input.owner, input.chat);
    const refused = refusal(ticket, draft.text, input.instruction);
    if (ticket === null || refused !== null) {
      entry.run = null;
      this.#fail(entry, refused);
      return;
    }
    run.ticket = ticket;
    this.#set(entry, { ...entry.state, status: "asking", reason: null });
    try {
      const answer = await this.#deps.request(
        {
          groupId: ticket.groupId,
          chatKey: input.chatKey,
          targetKey: input.target.targetKey,
          draftRevision: ticket.draftRevision,
        },
        run.controller.signal,
      );
      if (entry.run !== run) return;
      if (answer.kind !== "enqueued") {
        this.#fail(entry, answer.kind);
        return;
      }
      run.job = {
        network: input.connection.network,
        connectionId: input.connection.connectionId,
        generation: input.connection.generation,
        jobId: answer.jobId,
      };
      const stream = await this.#deps.stream({
        ...run.job,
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
      this.#settle(entry, run, stream);
    } catch (error) {
      // An ask a newer one cancelled ends quietly; its abort is not a failure.
      if (entry.run !== run) return;
      this.#deps.onError(error);
      this.#fail(entry, null);
    }
  }

  #fail(entry: wr<Entry>, code: string | null): void {
    entry.run = null;
    this.#set(entry, {
      answer: entry.state.answer,
      status: "failed",
      reason: reasonOf(code),
    });
  }

  /** Reads the stream of every ask that is out again, after a sync status hint. */
  async check(): Promise<void> {
    await Promise.all(
      [...this.#entries.values()].map((entry: wr<Entry>) =>
        this.#recheck(entry),
      ),
    );
  }

  async #recheck(entry: wr<Entry>): Promise<void> {
    const run = entry.run;
    if (run === null || run.job === null) return;
    try {
      this.#settle(entry, run, await this.#deps.read(run.job));
    } catch (error) {
      this.#deps.onError(error);
    }
  }

  /** Applies a stream's state to the ask that is out; a cancelled ask's answer is dropped. */
  #settle(entry: wr<Entry>, run: r<Run>, stream: r<JobStreamState>): void {
    if (entry.run !== run || run.ticket === null) return;
    switch (stream.state) {
      case "streaming":
        return;
      case "done": {
        const fill =
          stream.refined === null
            ? { kind: "stale" as const }
            : refinedFill(
                { kind: "refined", ...stream.refined },
                run.ticket.draftRevision,
              );
        if (fill.kind !== "fill") {
          this.#fail(entry, null);
          return;
        }
        entry.run = null;
        this.#set(entry, { answer: fill.text, status: "idle", reason: null });
        return;
      }
      case "failed":
      case "unknown":
        this.#fail(entry, stream.code);
    }
  }
}
