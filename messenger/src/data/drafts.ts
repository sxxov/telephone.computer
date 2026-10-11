import {
  canonicalChatKey,
  SourceMessageRef,
  type CanonicalChatRef,
} from "@telephone/contracts/source";
import {
  LocalConnection,
  LocalSendCommand,
  LocalSendStatus,
} from "@telephone/contracts/connector";
import { parseStoredDraft, type DraftPersistence } from "./draft-persistence";

export interface ComposerDraft {
  text: string;
  revision: number;
  activeGroupId: string | null;
  viewRevision: number;
  replyTo?: SourceMessageRef;
}

export interface DraftTicket {
  draftKey: string;
  groupId: string;
  draftRevision: number;
  viewRevision: number;
}

export interface SendTicket {
  draftKey: string;
  command: LocalSendCommand;
  draftRevision: number;
  viewRevision: number;
  activeGroupId: string | null;
}

export interface SendSubmission {
  ticket: SendTicket;
  active: boolean;
  generation: string;
  result: LocalSendStatus | null;
}

export class DraftStore {
  #drafts = new Map<string, ComposerDraft>();
  #submissions = new Map<string, SendSubmission>();
  #persistence: r<DraftPersistence> | null = null;
  #onPersistError: r<(error: unknown) => void> | null = null;
  #pending = new Map<string, Promise<void>>();

  static async open(
    persistence: r<DraftPersistence>,
    onPersistError: r<(error: unknown) => void>,
  ): Promise<DraftStore> {
    try {
      const store = new DraftStore();
      for (const row of await persistence.load()) {
        const saved = parseStoredDraft(row);
        if (saved !== null) store.#drafts.set(saved.key, saved.draft);
      }
      store.#persistence = persistence;
      store.#onPersistError = onPersistError;
      return store;
    } catch (error) {
      onPersistError(error);
      throw error;
    }
  }

  #write(key: string, draft: r<ComposerDraft>): void {
    this.#drafts.set(key, draft);
    const persistence = this.#persistence;
    if (persistence === null) return;
    const pending = this.#pending.get(key) ?? Promise.resolve();
    const write = pending
      .then(() => persistence.save(key, draft))
      .catch((error: unknown) => this.#onPersistError?.(error))
      .finally(() => {
        if (this.#pending.get(key) === write) this.#pending.delete(key);
      });
    this.#pending.set(key, write);
  }

  async drain(): Promise<void> {
    await Promise.all(this.#pending.values());
  }

  #key(localOwnerKey: string, chat: r<CanonicalChatRef>): string {
    return JSON.stringify([localOwnerKey, canonicalChatKey(chat)]);
  }

  read(localOwnerKey: string, chat: r<CanonicalChatRef>): ComposerDraft {
    const draft = this.#drafts.get(this.#key(localOwnerKey, chat));
    return draft === undefined
      ? {
          text: "",
          revision: 0,
          activeGroupId: null,
          viewRevision: 0,
        }
      : {
          ...draft,
          ...(draft.replyTo === undefined
            ? {}
            : {
                replyTo: SourceMessageRef.assert(
                  JSON.parse(JSON.stringify(draft.replyTo)),
                ),
              }),
        };
  }

  setReply(
    localOwnerKey: string,
    chat: r<CanonicalChatRef>,
    source: r<SourceMessageRef> | null,
  ): ComposerDraft {
    const current = this.read(localOwnerKey, chat);
    const next = { ...current, revision: current.revision + 1 };
    if (source === null) delete next.replyTo;
    else {
      const saved = SourceMessageRef.assert(JSON.parse(JSON.stringify(source)));
      if (canonicalChatKey(saved.chat) !== canonicalChatKey(chat))
        throw new Error("Reply belongs to another chat");
      next.replyTo = saved;
    }
    this.#write(this.#key(localOwnerKey, chat), next);
    return this.read(localOwnerKey, chat);
  }

  readSubmission(
    localOwnerKey: string,
    chat: r<CanonicalChatRef>,
  ): SendSubmission | null {
    const saved = this.#submissions.get(this.#key(localOwnerKey, chat));
    return saved === undefined
      ? null
      : {
          ...saved,
          ticket: {
            ...saved.ticket,
            command: LocalSendCommand.assert(
              JSON.parse(JSON.stringify(saved.ticket.command)),
            ),
          },
          result:
            saved.result === null
              ? null
              : LocalSendStatus.assert(
                  JSON.parse(JSON.stringify(saved.result)),
                ),
        };
  }

  canSend(localOwnerKey: string, chat: r<CanonicalChatRef>): boolean {
    const submission = this.#submissions.get(this.#key(localOwnerKey, chat));
    if (submission === undefined) return true;
    if (submission.active) return false;
    const result = submission.result;
    if (
      result?.kind === "absent" ||
      (result?.kind === "saved" &&
        result.record.status === "retryable_failure" &&
        !result.record.dispatchStarted)
    )
      return true;
    if (
      result === null ||
      result.kind !== "saved" ||
      result.record.status === "queued" ||
      !result.record.dispatchStarted
    )
      return false;
    return (
      this.read(localOwnerKey, chat).revision !==
      submission.ticket.draftRevision
    );
  }

  beginSend(
    localOwnerKey: string,
    connection: r<LocalConnection>,
    chat: r<CanonicalChatRef>,
    commandId: string,
  ): SendTicket | null {
    const draft = this.read(localOwnerKey, chat);
    if (!this.canSend(localOwnerKey, chat) || draft.text.trim() === "")
      return null;
    const command = LocalSendCommand.assert(
      JSON.parse(
        JSON.stringify({
          version: 1,
          connectionId: connection.connectionId,
          generation: connection.generation,
          commandId,
          chat,
          text: draft.text,
          ...(draft.replyTo === undefined ? {} : { replyTo: draft.replyTo }),
        }),
      ),
    );
    const ticket = {
      draftKey: this.#key(localOwnerKey, chat),
      command,
      draftRevision: draft.revision,
      viewRevision: draft.viewRevision,
      activeGroupId: draft.activeGroupId,
    };
    this.#submissions.set(ticket.draftKey, {
      ticket,
      active: true,
      generation: connection.generation,
      result: null,
    });
    return {
      ...ticket,
      command: LocalSendCommand.assert(JSON.parse(JSON.stringify(command))),
    };
  }

  finishSend(ticket: r<SendTicket>, result: r<LocalSendStatus> | null): void {
    const saved = this.#submissions.get(ticket.draftKey);
    if (
      saved === undefined ||
      saved.ticket.command.commandId !== ticket.command.commandId ||
      saved.generation !== ticket.command.generation
    )
      return;
    const connection = LocalConnection.assert({
      version: 1,
      network: saved.ticket.command.chat.network,
      connectionId: saved.ticket.command.connectionId,
      generation: saved.generation,
    });
    if (result !== null) this.recoverSend(ticket, result, connection);
    saved.active = false;
    this.#clearSentDraft(saved);
  }

  recoverSend(
    ticket: r<SendTicket>,
    result: r<LocalSendStatus>,
    connection: r<LocalConnection>,
  ): void {
    const saved = this.#submissions.get(ticket.draftKey);
    if (
      saved === undefined ||
      saved.ticket.command.commandId !== ticket.command.commandId
    )
      return;
    const handle = LocalConnection.assert(connection);
    const snapshot = LocalSendStatus.assert(JSON.parse(JSON.stringify(result)));
    if (
      snapshot.connectionId !== saved.ticket.command.connectionId ||
      snapshot.connectionId !== handle.connectionId ||
      snapshot.generation !== handle.generation ||
      snapshot.chat.network !== handle.network ||
      canonicalChatKey(snapshot.chat) !==
        canonicalChatKey(saved.ticket.command.chat) ||
      (snapshot.kind === "saved"
        ? snapshot.record.commandId
        : snapshot.commandId) !== saved.ticket.command.commandId
    )
      throw new Error("Send recovery belongs to another submission");
    if (snapshot.generation !== saved.generation) {
      // A current replacement handle exists only after the exact native predecessor drains.
      if (snapshot.generation === saved.ticket.command.generation) return;
      saved.active = false;
      saved.generation = snapshot.generation;
    }
    saved.result = snapshot;
    this.#clearSentDraft(saved);
  }

  #clearSentDraft(saved: r<SendSubmission>): void {
    const result = saved.result;
    if (
      saved.active ||
      result === null ||
      result.kind !== "saved" ||
      (result.record.status !== "source_confirmed" &&
        !(
          result.record.status === "outcome_unknown" &&
          result.record.dispatchStarted
        ))
    )
      return;
    const current = this.#drafts.get(saved.ticket.draftKey);
    const captured = saved.ticket;
    if (
      current === undefined ||
      current.revision !== captured.draftRevision ||
      current.viewRevision !== captured.viewRevision ||
      current.activeGroupId !== captured.activeGroupId ||
      current.text !== captured.command.text ||
      JSON.stringify(current.replyTo ?? null) !==
        JSON.stringify(captured.command.replyTo ?? null)
    )
      return;
    const next = { ...current, text: "", revision: current.revision + 1 };
    delete next.replyTo;
    this.#write(saved.ticket.draftKey, next);
  }

  selectGroup(
    localOwnerKey: string,
    chat: r<CanonicalChatRef>,
    groupId: string | null,
  ): ComposerDraft {
    const key = this.#key(localOwnerKey, chat);
    const current = this.read(localOwnerKey, chat);
    if (current.activeGroupId === groupId) return current;
    const next = {
      ...current,
      activeGroupId: groupId,
      viewRevision: current.viewRevision + 1,
    };
    this.#write(key, next);
    return next;
  }

  setText(
    localOwnerKey: string,
    chat: r<CanonicalChatRef>,
    text: string,
  ): ComposerDraft {
    const key = this.#key(localOwnerKey, chat);
    const current = this.read(localOwnerKey, chat);
    const next = { ...current, text, revision: current.revision + 1 };
    this.#write(key, next);
    return next;
  }

  beginSuggestion(
    localOwnerKey: string,
    chat: r<CanonicalChatRef>,
  ): DraftTicket | null {
    const current = this.read(localOwnerKey, chat);
    if (current.activeGroupId === null) return null;
    return {
      draftKey: this.#key(localOwnerKey, chat),
      groupId: current.activeGroupId,
      draftRevision: current.revision,
      viewRevision: current.viewRevision,
    };
  }

  applySuggestion(ticket: r<DraftTicket>, text: string): ComposerDraft | null {
    const current = this.#drafts.get(ticket.draftKey);
    if (
      current === undefined ||
      current.activeGroupId !== ticket.groupId ||
      current.revision !== ticket.draftRevision ||
      current.viewRevision !== ticket.viewRevision
    )
      return null;
    const next = { ...current, text, revision: current.revision + 1 };
    this.#write(ticket.draftKey, next);
    return next;
  }

  beginRefinement(
    localOwnerKey: string,
    chat: r<CanonicalChatRef>,
  ): DraftTicket | null {
    return this.beginSuggestion(localOwnerKey, chat);
  }

  applyRefinement(ticket: r<DraftTicket>, text: string): ComposerDraft | null {
    return this.applySuggestion(ticket, text);
  }
}
