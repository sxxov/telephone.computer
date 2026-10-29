import type {
  SendFile,
  SendLocation,
  SendStatus,
} from "@common/contracts/native/send";
import {
  canonicalChatKey,
  type CanonicalChatRef,
  type SourceMessageRef,
} from "@common/contracts/source";
import { parseStoredDraft, type DraftPersistence } from "./draft-persistence";

/**
 * A send's final outcome: the connector runtime's saved status, or its
 * refusal of a command it did not save (the chat or reply can no longer be
 * sent to). A refused command was never sent.
 */
export type SendOutcome =
  | {
      kind: "saved";
      status: Exclude<SendStatus, "queued">;
      dispatchStarted: boolean;
    }
  | { kind: "refused" };

/**
 * What a draft sends besides its text, which then is its caption: a file the
 * app holds (a picker's copy) or the place the person chose (M8).
 */
export type DraftAttachment = { file: SendFile } | { location: SendLocation };

/** One explicit send of a draft, kept with it until the next send. */
export interface SendCommand {
  /** Names this send to the connector runtime and never another one. */
  commandId: string;
  text: string;
  replyTo?: SourceMessageRef;
  attachment?: DraftAttachment;
  draftRevision: number;
  viewRevision: number;
  activeGroupId: string | null;
  /** Absent while the send waits for, or is with, the connector runtime. */
  outcome?: SendOutcome;
}

export interface ComposerDraft {
  text: string;
  /** How many lines `text` was read to be, at one window's width and text size: the field opens at its true height from the first frame. */
  lines?: { text: string; width: number; fontScale: number; count: number };
  revision: number;
  activeGroupId: string | null;
  viewRevision: number;
  replyTo?: SourceMessageRef;
  attachment?: DraftAttachment;
  send?: SendCommand;
}

export interface DraftTicket {
  draftKey: string;
  groupId: string;
  draftRevision: number;
  viewRevision: number;
}

/** A draft with its owner and chat, which its key encodes. */
export interface DraftEntry {
  owner: string;
  chat: CanonicalChatRef;
  draft: ComposerDraft;
}

const EMPTY: r<ComposerDraft> = {
  text: "",
  revision: 0,
  activeGroupId: null,
  viewRevision: 0,
};

/** The key of one owner's draft for one chat, shared by every group view. */
export function draftKey(owner: string, chat: r<CanonicalChatRef>): string {
  return JSON.stringify([owner, canonicalChatKey(chat)]);
}

/** True when the draft has not changed since the send captured it. */
function unchangedSince(
  draft: r<ComposerDraft>,
  send: r<SendCommand>,
): boolean {
  return (
    draft.revision === send.draftRevision &&
    draft.viewRevision === send.viewRevision &&
    draft.activeGroupId === send.activeGroupId
  );
}

/** The source may have delivered the message, so it is never sent again. */
function dispatched(outcome: r<SendOutcome>): boolean {
  return (
    outcome.kind === "saved" &&
    outcome.dispatchStarted &&
    (outcome.status === "source_confirmed" ||
      outcome.status === "outcome_unknown")
  );
}

/**
 * A reply target lasts as long as the session that chose it. A draft read
 * from the database keeps its text, attachment and waiting send but not its
 * reply strip. The revision stays, so a send that was waiting still clears
 * the draft when it settles.
 */
function withoutReplyTarget(entry: r<DraftEntry>): r<DraftEntry> {
  const { replyTo: _chosenEarlier, ...draft } = entry.draft;
  return { ...entry, draft };
}

/**
 * One composer draft per owner and chat across group views (C56), kept in
 * the local database. A draft also keeps its latest send command, so a send
 * that was waiting when the app stopped resumes under the same command id.
 */
export class DraftStore {
  readonly #entries = new Map<string, r<DraftEntry>>();
  readonly #listeners = new Set<() => void>();
  readonly #writes = new Map<string, Promise<void>>();
  #persistence: r<DraftPersistence> | null = null;
  #onPersistError: r<(error: unknown) => void> | null = null;

  static async open(
    persistence: r<DraftPersistence>,
    onPersistError: r<(error: unknown) => void>,
  ): Promise<DraftStore> {
    try {
      const store = new DraftStore();
      for (const row of await persistence.load()) {
        const saved = parseStoredDraft(row);
        if (saved !== null)
          store.#entries.set(saved.key, withoutReplyTarget(saved.entry));
      }
      store.#persistence = persistence;
      store.#onPersistError = onPersistError;
      return store;
    } catch (error) {
      onPersistError(error);
      throw error;
    }
  }

  /** Calls the listener after every draft change; returns its removal. */
  subscribe(listener: r<() => void>): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Replaces a draft and queues its row write behind the key's earlier
   * writes. The promise rejects when the row was not written; the failure is
   * also reported once to the store's error listener.
   */
  #store(key: string, entry: r<DraftEntry>): Promise<void> {
    this.#entries.set(key, entry);
    for (const listener of this.#listeners) listener();
    const persistence = this.#persistence;
    if (persistence === null) return Promise.resolve();
    const write = (this.#writes.get(key) ?? Promise.resolve()).then(() =>
      persistence.save(key, entry.draft),
    );
    const queued = write
      .then(
        () => undefined,
        (error: unknown) => this.#onPersistError?.(error),
      )
      .finally(() => {
        if (this.#writes.get(key) === queued) this.#writes.delete(key);
      });
    this.#writes.set(key, queued);
    return write;
  }

  #update(
    owner: string,
    chat: r<CanonicalChatRef>,
    draft: r<ComposerDraft>,
  ): Promise<void> {
    return this.#store(draftKey(owner, chat), { owner, chat, draft });
  }

  /** Waits for every queued row write. */
  async drain(): Promise<void> {
    await Promise.all(this.#writes.values());
  }

  read(owner: string, chat: r<CanonicalChatRef>): r<ComposerDraft> {
    return this.#entries.get(draftKey(owner, chat))?.draft ?? EMPTY;
  }

  /** Every draft whose send still waits for the connector runtime. */
  waiting(): readonly r<DraftEntry>[] {
    return [...this.#entries.values()].filter(
      (entry: r<DraftEntry>) =>
        entry.draft.send !== undefined &&
        entry.draft.send.outcome === undefined,
    );
  }

  setText(
    owner: string,
    chat: r<CanonicalChatRef>,
    text: string,
  ): r<ComposerDraft> {
    const { lines: _read, ...current } = this.read(owner, chat);
    const next = { ...current, text, revision: current.revision + 1 };
    void this.#update(owner, chat, next);
    return next;
  }

  /** Keeps the line count its text was read to be, when it is the draft's text now and says something new. */
  setLinesRead(
    owner: string,
    chat: r<CanonicalChatRef>,
    read: r<NonNullable<ComposerDraft["lines"]>>,
  ): r<ComposerDraft> {
    const current = this.read(owner, chat);
    const same = current.lines;
    if (
      current.text !== read.text ||
      (same?.count === read.count &&
        same.width === read.width &&
        same.fontScale === read.fontScale)
    )
      return current;
    const next = { ...current, lines: { ...read } };
    void this.#update(owner, chat, next);
    return next;
  }

  setReply(
    owner: string,
    chat: r<CanonicalChatRef>,
    source: r<SourceMessageRef> | null,
  ): r<ComposerDraft> {
    if (
      source !== null &&
      canonicalChatKey(source.chat) !== canonicalChatKey(chat)
    )
      throw new Error("Reply belongs to another chat");
    const { replyTo: _replaced, ...current } = this.read(owner, chat);
    const next = {
      ...current,
      ...(source === null ? {} : { replyTo: source }),
      revision: current.revision + 1,
    };
    void this.#update(owner, chat, next);
    return next;
  }

  selectGroup(
    owner: string,
    chat: r<CanonicalChatRef>,
    groupId: string | null,
  ): r<ComposerDraft> {
    const current = this.read(owner, chat);
    if (current.activeGroupId === groupId) return current;
    const next = {
      ...current,
      activeGroupId: groupId,
      viewRevision: current.viewRevision + 1,
    };
    void this.#update(owner, chat, next);
    return next;
  }

  setAttachment(
    owner: string,
    chat: r<CanonicalChatRef>,
    attachment: r<DraftAttachment> | null,
  ): r<ComposerDraft> {
    const { attachment: _replaced, ...current } = this.read(owner, chat);
    const next = {
      ...current,
      ...(attachment === null ? {} : { attachment }),
      revision: current.revision + 1,
    };
    void this.#update(owner, chat, next);
    return next;
  }

  /**
   * Whether an explicit send may start: the draft has text or an attachment,
   * no earlier send still waits, and a sent draft has changed since it was
   * sent.
   */
  canSend(owner: string, chat: r<CanonicalChatRef>): boolean {
    const draft = this.read(owner, chat);
    const send = draft.send;
    if (draft.text.trim() === "" && draft.attachment === undefined)
      return false;
    if (send === undefined) return true;
    if (send.outcome === undefined) return false;
    return !dispatched(send.outcome) || draft.revision !== send.draftRevision;
  }

  /**
   * Records an explicit send of the draft under a new command id and resolves
   * once the command is written, so a send the runtime may receive is never
   * lost on restart. Resolves null when no send may start.
   */
  async beginSend(
    owner: string,
    chat: r<CanonicalChatRef>,
    commandId: string,
  ): Promise<r<SendCommand> | null> {
    const current = this.read(owner, chat);
    if (!this.canSend(owner, chat)) return null;
    if (commandId === "" || commandId === current.send?.commandId)
      throw new Error("A send command id is never reused");
    const send: r<SendCommand> = {
      commandId,
      text: current.text,
      ...(current.replyTo === undefined ? {} : { replyTo: current.replyTo }),
      ...(current.attachment === undefined
        ? {}
        : { attachment: current.attachment }),
      draftRevision: current.revision,
      viewRevision: current.viewRevision,
      activeGroupId: current.activeGroupId,
    };
    try {
      await this.#update(owner, chat, { ...current, send });
    } catch (error) {
      this.#restoreSend(owner, chat, current.send);
      throw error;
    }
    return send;
  }

  // Typing may have continued since; only the unwritten command is undone.
  #restoreSend(
    owner: string,
    chat: r<CanonicalChatRef>,
    send: r<SendCommand> | undefined,
  ): void {
    const { send: _unwritten, ...latest } = this.read(owner, chat);
    this.#entries.set(draftKey(owner, chat), {
      owner,
      chat,
      draft: send === undefined ? latest : { ...latest, send },
    });
    for (const listener of this.#listeners) listener();
  }

  /**
   * Records the final outcome of the draft's waiting send. A send the source
   * may have delivered clears the draft, unless the user changed it since.
   */
  settleSend(
    owner: string,
    chat: r<CanonicalChatRef>,
    commandId: string,
    outcome: r<SendOutcome>,
  ): void {
    const current = this.read(owner, chat);
    const send = current.send;
    if (send?.commandId !== commandId || send.outcome !== undefined) return;
    const settled = { ...current, send: { ...send, outcome } };
    if (!dispatched(outcome) || !unchangedSince(current, send)) {
      void this.#update(owner, chat, settled);
      return;
    }
    const { replyTo: _sent, attachment: _attached, ...cleared } = settled;
    void this.#update(owner, chat, {
      ...cleared,
      text: "",
      revision: current.revision + 1,
    });
  }

  beginSuggestion(
    owner: string,
    chat: r<CanonicalChatRef>,
  ): DraftTicket | null {
    const current = this.read(owner, chat);
    if (current.activeGroupId === null) return null;
    return {
      draftKey: draftKey(owner, chat),
      groupId: current.activeGroupId,
      draftRevision: current.revision,
      viewRevision: current.viewRevision,
    };
  }

  /** Fills the draft only if it has not changed since the ticket (U06). */
  applySuggestion(
    ticket: r<DraftTicket>,
    text: string,
  ): r<ComposerDraft> | null {
    const entry = this.#entries.get(ticket.draftKey);
    if (
      entry === undefined ||
      entry.draft.activeGroupId !== ticket.groupId ||
      entry.draft.revision !== ticket.draftRevision ||
      entry.draft.viewRevision !== ticket.viewRevision
    )
      return null;
    const next = { ...entry.draft, text, revision: entry.draft.revision + 1 };
    void this.#store(ticket.draftKey, { ...entry, draft: next });
    return next;
  }

  beginRefinement(
    owner: string,
    chat: r<CanonicalChatRef>,
  ): DraftTicket | null {
    return this.beginSuggestion(owner, chat);
  }

  applyRefinement(
    ticket: r<DraftTicket>,
    text: string,
  ): r<ComposerDraft> | null {
    return this.applySuggestion(ticket, text);
  }
}
