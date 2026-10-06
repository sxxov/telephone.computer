import type { ReadCommonSuggestionResult } from "@telephone/contracts/observed-work";
import {
  canonicalChatKey,
  sourcePartKey,
  type CanonicalChatRef,
  type SourceMessageRef,
} from "@telephone/contracts/source";
import type { SuggestionState } from "@telephone/contracts/suggestions";
import type { CookieClient, readCommonSuggestion } from "./control";
import { DraftStore, type ComposerDraft, type DraftTicket } from "./drafts";

export interface CommonSuggestionScope {
  client: CookieClient;
  origin: string;
  actorId: string;
  sessionId: string;
  groupId: string;
  accessRevision: number;
  ruleRevision: number;
  assignmentId: string;
  assignmentEpoch: number;
  connectionId: string;
  generation: string;
  ownerConnectionId: string;
  chat: CanonicalChatRef;
}

export interface CommonSuggestionTarget {
  source: SourceMessageRef;
  sequence: string;
  text: string;
}

export interface CommonSuggestionViewInput {
  scope: CommonSuggestionScope | null;
  visible: readonly CommonSuggestionTarget[];
  uploadSeed: { id: string; source: SourceMessageRef } | null;
}

export interface CommonSuggestionSnapshot {
  binding: string;
  token: number;
  target: CommonSuggestionTarget;
  state: SuggestionState;
  stale: boolean;
}

export class CommonSuggestionView {
  #drafts: wr<
    Pick<
      DraftStore,
      "beginSuggestion" | "applySuggestion" | "read" | "readSubmission"
    >
  >;
  #read: r<typeof readCommonSuggestion>;
  #publish: wr<(snapshot: r<CommonSuggestionSnapshot> | null) => void> | null;
  #scope: r<CommonSuggestionScope> | null = null;
  #scopeKey = "";
  #selected: r<CommonSuggestionTarget> | null = null;
  #explicit = false;
  #seed: string | null = null;
  #snapshot: r<CommonSuggestionSnapshot> | null = null;
  #ticket: DraftTicket | null = null;
  #sendCommandId: string | null = null;
  #controller: AbortController | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #task: Promise<void> | null = null;
  #queued = false;
  #token = 0;
  #closed = false;

  constructor(
    drafts: wr<
      Pick<
        DraftStore,
        "beginSuggestion" | "applySuggestion" | "read" | "readSubmission"
      >
    >,
    read: r<typeof readCommonSuggestion>,
    publish: wr<(snapshot: r<CommonSuggestionSnapshot> | null) => void>,
  ) {
    this.#drafts = drafts;
    this.#read = read;
    this.#publish = publish;
  }

  #key(scope: r<CommonSuggestionScope>): string {
    return JSON.stringify([
      scope.origin,
      scope.actorId,
      scope.sessionId,
      scope.groupId,
      scope.accessRevision,
      scope.ruleRevision,
      scope.assignmentId,
      scope.assignmentEpoch,
      scope.connectionId,
      scope.generation,
      scope.ownerConnectionId,
      canonicalChatKey(scope.chat),
    ]);
  }

  #binding(target: r<CommonSuggestionTarget>): string {
    return JSON.stringify([
      this.#scopeKey,
      sourcePartKey(target.source),
      target.source.revisionId ?? null,
      target.sequence,
      target.text,
    ]);
  }

  #visible(
    input: r<CommonSuggestionViewInput>,
    source: r<SourceMessageRef>,
  ): r<CommonSuggestionTarget> | null {
    if (
      input.scope === null ||
      canonicalChatKey(source.chat) !== canonicalChatKey(input.scope.chat)
    )
      return null;
    return (
      input.visible.find(
        (target: r<CommonSuggestionTarget>) =>
          sourcePartKey(target.source) === sourcePartKey(source) &&
          target.source.revisionId === source.revisionId,
      ) ?? null
    );
  }

  #sameScope(input: r<CommonSuggestionViewInput>): boolean {
    return (
      !this.#closed &&
      input.scope !== null &&
      this.#scope !== null &&
      input.scope.client === this.#scope.client &&
      this.#key(input.scope) === this.#scopeKey
    );
  }

  #emit(): void {
    this.#publish?.(this.#snapshot);
  }

  #abort(): void {
    this.#controller?.abort();
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#ticket = null;
  }

  update(input: r<CommonSuggestionViewInput>): void {
    if (this.#closed) return;
    if (!this.#sameScope(input)) {
      this.#abort();
      this.#queued = false;
      this.#selected = null;
      this.#snapshot = null;
      this.#explicit = false;
      this.#seed = null;
      this.#scope =
        input.scope === null
          ? null
          : { ...input.scope, chat: { ...input.scope.chat } };
      this.#scopeKey = input.scope === null ? "" : this.#key(input.scope);
      this.#emit();
    }
    if (this.#scope === null) return;
    if (this.#selected !== null) {
      const current = this.#visible(input, this.#selected.source);
      if (
        current === null ||
        this.#binding(current) !== this.#binding(this.#selected)
      ) {
        this.#abort();
        this.#queued = false;
        this.#selected = null;
        this.#snapshot = null;
        this.#emit();
      }
    }
    const seed = input.uploadSeed;
    if (seed !== null && seed.id !== this.#seed) {
      this.#seed = seed.id;
      if (!this.#explicit) {
        const target = this.#visible(input, seed.source);
        if (target !== null) this.#select(target);
      }
    }
  }

  show(input: r<CommonSuggestionViewInput>, source: r<SourceMessageRef>): void {
    this.update(input);
    if (!this.#sameScope(input)) return;
    const target = this.#visible(input, source);
    if (target === null) return;
    this.#explicit = true;
    this.#select(target);
  }

  refresh(input: r<CommonSuggestionViewInput>): void {
    this.update(input);
    if (this.#sameScope(input) && this.#selected !== null)
      this.#select(this.#selected);
  }

  #select(target: r<CommonSuggestionTarget>): void {
    this.#abort();
    this.#selected = {
      ...target,
      source: { ...target.source, chat: { ...target.source.chat } },
    };
    this.#snapshot = null;
    this.#queued = true;
    this.#emit();
    if (this.#task === null) this.#dispatch();
  }

  #dispatch(): void {
    const scope = this.#scope;
    const selected = this.#selected;
    if (this.#closed || !this.#queued || scope === null || selected === null)
      return;
    this.#queued = false;
    const binding = this.#binding(selected);
    const controller = new AbortController();
    this.#controller = controller;
    const token = ++this.#token;
    const target = { groupId: scope.groupId, source: selected.source };
    const current = (): boolean =>
      !this.#closed &&
      !controller.signal.aborted &&
      this.#controller === controller &&
      this.#selected !== null &&
      this.#binding(this.#selected) === binding;
    this.#snapshot = {
      binding,
      token,
      target: selected,
      state: { kind: "pending", target, requestId: `common-read-${token}` },
      stale: false,
    };
    this.#emit();
    this.#timer = setTimeout(() => {
      if (!current()) return;
      this.#abort();
      this.#snapshot = {
        binding,
        token,
        target: selected,
        state: { kind: "unavailable", target, retryable: true },
        stale: false,
      };
      this.#emit();
    }, 5000);
    this.#task = Promise.resolve()
      .then(async (): Promise<void> => {
        if (!current()) return;
        const ticket = this.#drafts.beginSuggestion(
          scope.connectionId,
          scope.chat,
        );
        if (ticket === null || ticket.groupId !== scope.groupId) {
          this.#snapshot = {
            binding,
            token,
            target: selected,
            state: { kind: "unavailable", target, retryable: false },
            stale: false,
          };
          this.#emit();
          return;
        }
        const sendCommandId =
          this.#drafts.readSubmission(scope.connectionId, scope.chat)?.ticket
            .command.commandId ?? null;
        try {
          const result: ReadCommonSuggestionResult = await this.#read(
            scope.client,
            scope.origin,
            {
              groupId: scope.groupId,
              ownerConnectionId: scope.ownerConnectionId,
              source: selected.source,
            },
            controller.signal,
            current,
          );
          if (!current()) return;
          this.#ticket = ticket;
          this.#sendCommandId = sendCommandId;
          this.#snapshot = {
            binding,
            token,
            target: selected,
            stale: false,
            state:
              result.kind === "ready"
                ? {
                    kind: "ready",
                    target,
                    suggestionId: result.suggestionId,
                    text: result.text,
                  }
                : {
                    kind: "unavailable",
                    target,
                    retryable: result.kind !== "not_authorized",
                  },
          };
          this.#emit();
        } catch {
          if (!current()) return;
          this.#snapshot = {
            binding,
            token,
            target: selected,
            state: { kind: "unavailable", target, retryable: true },
            stale: false,
          };
          this.#emit();
        }
      })
      .finally(() => {
        if (this.#timer !== null) clearTimeout(this.#timer);
        this.#timer = null;
        this.#controller = null;
        this.#task = null;
        if (!this.#closed && this.#queued) this.#dispatch();
      });
  }

  snapshot(
    input: r<CommonSuggestionViewInput>,
  ): r<CommonSuggestionSnapshot> | null {
    if (!this.#sameScope(input) || this.#snapshot === null) return null;
    const current = this.#visible(input, this.#snapshot.target.source);
    if (current === null || this.#binding(current) !== this.#snapshot.binding)
      return null;
    const scope = this.#scope;
    const ticket = this.#ticket;
    if (
      scope === null ||
      ticket === null ||
      this.#snapshot.state.kind !== "ready"
    )
      return this.#snapshot;
    const draft = this.#drafts.read(scope.connectionId, scope.chat);
    const submission = this.#drafts.readSubmission(
      scope.connectionId,
      scope.chat,
    );
    const stale =
      draft.activeGroupId !== ticket.groupId ||
      draft.revision !== ticket.draftRevision ||
      draft.viewRevision !== ticket.viewRevision ||
      submission?.active === true ||
      (submission?.ticket.command.commandId ?? null) !== this.#sendCommandId;
    return stale && !this.#snapshot.stale
      ? { ...this.#snapshot, stale: true }
      : this.#snapshot;
  }

  use(
    input: r<CommonSuggestionViewInput>,
    token: number,
  ): ComposerDraft | null {
    this.update(input);
    const snapshot = this.snapshot(input);
    if (
      snapshot === null ||
      snapshot.token !== token ||
      snapshot.state.kind !== "ready" ||
      snapshot.stale ||
      this.#ticket === null
    )
      return null;
    const applied = this.#drafts.applySuggestion(
      this.#ticket,
      snapshot.state.text,
    );
    if (applied === null) {
      this.#snapshot = { ...snapshot, stale: true };
      this.#emit();
    }
    return applied;
  }

  close(): Promise<void> {
    this.#closed = true;
    this.#publish = null;
    this.#queued = false;
    this.#abort();
    this.#scope = null;
    this.#selected = null;
    this.#snapshot = null;
    return this.#task ?? Promise.resolve();
  }
}
