import type {
  ReadSendStatusRequest,
  ReadSendStatusResponse,
  SendAttachmentRequest,
  SendMessageRequest,
  SendMessageResponse,
  SendRecord,
  SendReply,
} from "@common/contracts/native/send";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import {
  draftKey,
  type DraftEntry,
  type DraftStore,
  type SendCommand,
  type SendOutcome,
} from "../../data/drafts";
import type { ReadConnection } from "../../native/read-model";
import { pendingEntry, type LiveSend } from "./live-send";

/** The native send calls the outbox makes; the app passes the bridge. */
export interface SendBridge {
  sendMessage(request: r<SendMessageRequest>): Promise<SendMessageResponse>;
  sendAttachment(
    request: r<SendAttachmentRequest>,
  ): Promise<SendMessageResponse>;
  readSendStatus(
    request: r<ReadSendStatusRequest>,
  ): Promise<ReadSendStatusResponse>;
}

/**
 * Why a waiting send has not settled: it is with the runtime now, the source
 * was not connected, or the runtime could not be reached.
 */
export type DeliveryNote = "sending" | "unavailable" | "failed";

type Drafts = r<
  Pick<DraftStore, "beginSend" | "canSend" | "settleSend" | "read" | "waiting">
>;

/** The saved record as a final outcome; null while it is still queued. */
function outcomeOf(record: r<SendRecord>): SendOutcome | null {
  if (record.status !== "queued")
    return {
      kind: "saved",
      status: record.status,
      dispatchStarted: record.dispatchStarted,
    };
  // Dispatch began in an earlier run and never finished: it may have been
  // delivered, so it is reported as unknown and never sent again.
  return record.dispatchStarted
    ? { kind: "saved", status: "outcome_unknown", dispatchStarted: true }
    : null;
}

function sendReply(source: r<SourceMessageRef>): SendReply {
  return {
    messageId: source.messageId,
    ...(source.partId === undefined ? {} : { partId: source.partId }),
    ...(source.revisionId === undefined
      ? {}
      : { revisionId: source.revisionId }),
  };
}

/**
 * Hands each explicit send to the connector runtime under its own command id,
 * one at a time. A send the runtime cannot take yet waits with its draft and
 * is delivered again, under the same id, when `deliver` or `flush` runs; the
 * runtime returns the saved outcome for an id it already has, so a message is
 * never sent twice, and a new send always gets a new id.
 */
export class Outbox {
  readonly #drafts: Drafts;
  readonly #bridge: r<SendBridge>;
  readonly #newCommandId: r<() => string>;
  readonly #onError: r<(error: unknown) => void>;
  readonly #now: r<() => string>;
  readonly #notes = new Map<string, DeliveryNote>();
  readonly #live = new Map<string, r<LiveSend>>();
  readonly #listeners = new Set<() => void>();
  #tail: Promise<void> = Promise.resolve();

  constructor(
    drafts: Drafts,
    bridge: r<SendBridge>,
    newCommandId: r<() => string>,
    onError: r<(error: unknown) => void>,
    now: r<() => string> = () => new Date().toISOString(),
  ) {
    this.#drafts = drafts;
    this.#bridge = bridge;
    this.#newCommandId = newCommandId;
    this.#onError = onError;
    this.#now = now;
  }

  subscribe(listener: r<() => void>): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  note(owner: string, chat: r<CanonicalChatRef>): DeliveryNote | null {
    return this.#notes.get(draftKey(owner, chat)) ?? null;
  }

  /**
   * The chat's latest send as this run knows it: from the tap that started
   * it (before the command is written), then the runtime's saved record. The
   * timeline draws it until the runtime's own list has it, so a send is on
   * screen from the tap to its echo with no gap.
   */
  live(owner: string, chat: r<CanonicalChatRef>): r<LiveSend> | null {
    return this.#live.get(draftKey(owner, chat)) ?? null;
  }

  #setLive(key: string, live: r<LiveSend> | null): void {
    if (live === null) this.#live.delete(key);
    else this.#live.set(key, live);
    for (const listener of this.#listeners) listener();
  }

  #setNote(key: string, note: DeliveryNote | null): void {
    if (note === null) this.#notes.delete(key);
    else this.#notes.set(key, note);
    for (const listener of this.#listeners) listener();
  }

  /**
   * Starts an explicit send of the draft under a new command id; false when
   * none may start or the command could not be written, which is reported.
   */
  async send(
    owner: string,
    chat: r<CanonicalChatRef>,
    connection: r<ReadConnection>,
  ): Promise<boolean> {
    // An id is drawn only for a send that will start.
    if (!this.#drafts.canSend(owner, chat)) return false;
    const key = draftKey(owner, chat);
    const commandId = this.#newCommandId();
    // The bubble is on screen in the frame of the tap: the draft's change, which
    // clears the field, and this one reach the screen together.
    this.#setLive(key, {
      entry: pendingEntry(
        commandId,
        this.#drafts.read(owner, chat),
        this.#now(),
      ),
      refused: false,
    });
    let command: r<SendCommand> | null;
    try {
      command = await this.#drafts.beginSend(owner, chat, commandId);
    } catch (error) {
      this.#setLive(key, null);
      this.#onError(error);
      return false;
    }
    if (command === null) {
      this.#setLive(key, null);
      return false;
    }
    await this.deliver(owner, chat, connection);
    return true;
  }

  /** Delivers every waiting send whose owner is one of these connections. */
  async flush(connections: readonly r<ReadConnection>[]): Promise<void> {
    await Promise.all(
      this.#drafts.waiting().flatMap((entry: r<DraftEntry>) => {
        const connection = connections.find(
          (open: r<ReadConnection>) =>
            open.connectionId === entry.owner &&
            open.network === entry.chat.network,
        );
        return connection === undefined
          ? []
          : [this.deliver(entry.owner, entry.chat, connection)];
      }),
    );
  }

  /**
   * Delivers the draft's waiting send, or reads its saved outcome. A failed
   * native call leaves the send waiting and is reported to `onError`.
   */
  deliver(
    owner: string,
    chat: r<CanonicalChatRef>,
    connection: r<ReadConnection>,
  ): Promise<void> {
    const key = draftKey(owner, chat);
    const command = this.#drafts.read(owner, chat).send;
    if (
      command === undefined ||
      command.outcome !== undefined ||
      this.#notes.get(key) === "sending"
    )
      return Promise.resolve();
    // A send that waited through a restart is drawn from its command.
    if (this.#live.get(key)?.entry.commandId !== command.commandId)
      this.#live.set(key, {
        entry: pendingEntry(command.commandId, command, this.#now()),
        refused: false,
      });
    this.#setNote(key, "sending");
    const attempt = this.#tail.then(() =>
      this.#attempt(owner, chat, connection, command),
    );
    this.#tail = attempt.then(
      () => undefined,
      () => undefined,
    );
    return attempt.then(
      (note: DeliveryNote | null) => this.#setNote(key, note),
      (error: unknown) => {
        this.#setNote(key, "failed");
        this.#onError(error);
      },
    );
  }

  // Reads first: an id the runtime already saved is never sent again, even
  // when its chat or reply could no longer take a new send.
  async #attempt(
    owner: string,
    chat: r<CanonicalChatRef>,
    connection: r<ReadConnection>,
    command: r<SendCommand>,
  ): Promise<DeliveryNote | null> {
    const scope = {
      network: connection.network,
      connectionId: connection.connectionId,
      generation: connection.generation,
      accountId: chat.accountId,
      conversationId: chat.conversationId,
    };
    const saved = await this.#bridge.readSendStatus({
      ...scope,
      commandId: command.commandId,
    });
    if (saved.record !== null)
      return this.#settle(owner, chat, command, saved.record);
    const replyTo =
      command.replyTo === undefined
        ? {}
        : { replyTo: sendReply(command.replyTo) };
    const sent =
      command.attachment === undefined
        ? await this.#bridge.sendMessage({
            ...scope,
            commandId: command.commandId,
            text: command.text,
            ...replyTo,
          })
        : await this.#bridge.sendAttachment({
            ...scope,
            commandId: command.commandId,
            // The text is the caption, or a place's comment; none is none.
            ...(command.text === "" ? {} : { caption: command.text }),
            ...command.attachment,
            ...replyTo,
          });
    if (sent.outcome === "unavailable") return "unavailable";
    if (sent.outcome === "refused") {
      // Nothing was saved: the bubble stays, as a failure, until the draft changes.
      const key = draftKey(owner, chat);
      const live = this.#live.get(key);
      if (live !== undefined) this.#live.set(key, { ...live, refused: true });
      this.#drafts.settleSend(owner, chat, command.commandId, {
        kind: "refused",
      });
      return null;
    }
    if (sent.record === null) throw new Error("A saved send has no record");
    return this.#settle(owner, chat, command, sent.record);
  }

  #settle(
    owner: string,
    chat: r<CanonicalChatRef>,
    command: r<SendCommand>,
    record: r<SendRecord>,
  ): DeliveryNote | null {
    this.#live.set(draftKey(owner, chat), { entry: record, refused: false });
    const outcome = outcomeOf(record);
    // Still queued by a call this run did not make: it settles on a change.
    if (outcome === null) return "unavailable";
    this.#drafts.settleSend(owner, chat, command.commandId, outcome);
    return null;
  }
}
