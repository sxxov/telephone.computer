import type {
  SendAttachmentSummary,
  SendRecord,
  SendStatus,
} from "@common/contracts/native/send";
import type { CanonicalChatRef } from "@common/contracts/source";
import type { ComposerDraft } from "../../../packages/client/messenger/src/data/drafts";
import type { NativeBridgeModule } from "../../../packages/client/messenger/src/native/bridge";

export const connection = {
  network: "whatsapp",
  connectionId: "c".repeat(48),
  generation: "g".repeat(48),
} as const;
export const owner = connection.connectionId;
export const chat = {
  network: "whatsapp",
  accountId: "60123456789",
  conversationId: "120363000000000001@g.us",
} satisfies CanonicalChatRef;

type Call = { method: string; request: Record<string, unknown> };

/**
 * The connector runtime's send calls as the Go runtime answers them: a
 * command id is saved once with its text and later sends of the same id
 * return the saved outcome; while the source is offline nothing is saved.
 */
export class FakeSendRuntime {
  readonly calls: Call[] = [];
  readonly saved = new Map<string, SendRecord>();
  /** The source is connected; when false, sends are `unavailable`. */
  online = true;
  /** The chat or reply cannot take sends; sends are `refused`. */
  refuses = false;
  /** The outcome the source gives the next new command. */
  next: { status: SendStatus; dispatchStarted: boolean } = {
    status: "source_confirmed",
    dispatchStarted: true,
  };
  /** Fails every native call, as a closed or reopening connector does. */
  failing: Error | null = null;
  inFlight = 0;
  maxInFlight = 0;
  #waiters: { count: number; resolve: () => void }[] = [];
  #release: Promise<void> = Promise.resolve();
  #sequence = 0;

  readonly native: NativeBridgeModule = {
    call: async (network: string, method: string, request: string) => {
      const parsed = JSON.parse(request) as Record<string, unknown>;
      this.calls.push({ method, request: parsed });
      for (const waiter of this.#waiters)
        if (this.calls.length >= waiter.count) waiter.resolve();
      this.inFlight += 1;
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
      try {
        await this.#release;
        if (this.failing !== null) throw this.failing;
        if (network !== "whatsapp") throw new Error("foreign runtime");
        return JSON.stringify(this.#answer(method, parsed));
      } finally {
        this.inFlight -= 1;
      }
    },
    addListener: () => ({ remove: () => undefined }),
  };

  /** Holds every native call until the returned release runs. */
  hold(): () => void {
    const held = Promise.withResolvers<void>();
    this.#release = held.promise;
    return () => {
      this.#release = Promise.resolve();
      held.resolve();
    };
  }

  /** Resolves once this many native calls have arrived. */
  untilCalls(count: number): Promise<void> {
    const arrived = Promise.withResolvers<void>();
    if (this.calls.length >= count) arrived.resolve();
    else this.#waiters.push({ count, resolve: arrived.resolve });
    return arrived.promise;
  }

  /** Saves a command as an earlier run would have left it. */
  save(commandId: string, text: string, status: SendStatus, started: boolean) {
    this.saved.set(commandId, this.#record(commandId, text, status, started));
  }

  sentIds(): string[] {
    return this.calls
      .filter((call: r<Call>) => call.method === "sendMessage")
      .map((call: r<Call>) => String(call.request.commandId));
  }

  /** The `sendAttachment` calls, as the runtime received them. */
  attachmentCalls(): Record<string, unknown>[] {
    return this.calls
      .filter((call: r<Call>) => call.method === "sendAttachment")
      .map((call: r<Call>) => call.request);
  }

  #record(
    commandId: string,
    text: string,
    status: SendStatus,
    dispatchStarted: boolean,
    attachment?: r<SendAttachmentSummary>,
  ): SendRecord {
    this.#sequence += 1;
    return {
      commandId,
      sequence: String(this.#sequence),
      submittedAt: "2026-10-13T08:00:00Z",
      dispatchStarted,
      status,
      text,
      replyTo: null,
      ...(attachment === undefined ? {} : { attachment }),
      echo: null,
      removed: false,
    };
  }

  #answer(method: string, request: r<Record<string, unknown>>): unknown {
    const commandId = String(request.commandId);
    if (method === "readSendStatus")
      return { commandId, record: this.saved.get(commandId) ?? null };
    if (method !== "sendMessage" && method !== "sendAttachment")
      throw new Error(`Unexpected ${method}`);
    if (!this.online) return { outcome: "unavailable", record: null };
    if (this.refuses) return { outcome: "refused", record: null };
    const text = String(request.text ?? request.caption ?? "");
    const attachment = attachmentOf(request);
    const existing = this.saved.get(commandId);
    if (existing !== undefined && existing.text !== text)
      throw new Error("send command conflicts with original payload");
    const record =
      existing ??
      this.#record(
        commandId,
        text,
        this.next.status,
        this.next.dispatchStarted,
        attachment,
      );
    this.saved.set(commandId, record);
    return { outcome: "saved", record };
  }
}

/** What a `sendAttachment` request carries, as a record's summary. */
function attachmentOf(
  request: r<Record<string, unknown>>,
): SendAttachmentSummary | undefined {
  const file = request.file as
    { kind: SendAttachmentSummary["kind"]; name: string } | undefined;
  if (file !== undefined) return { kind: file.kind, name: file.name };
  return request.location === undefined
    ? undefined
    : { kind: "location", name: null };
}

/** Command ids in order, and every id handed out. */
export function commandIds(prefix = "command") {
  const issued: string[] = [];
  return {
    issued,
    next: () => {
      const id = `${prefix}-${String(issued.length + 1)}`;
      issued.push(id);
      return id;
    },
  };
}

/** Draft rows kept in memory, as the SQLite table keeps them. */
export function memoryRows() {
  const rows = new Map<string, string>();
  return {
    rows,
    persistence: {
      async load() {
        return [...rows].map(([key, body]: readonly [string, string]) => ({
          key,
          body,
        }));
      },
      async save(key: string, draft: r<ComposerDraft>) {
        rows.set(key, JSON.stringify(draft));
      },
      async remove(key: string) {
        rows.delete(key);
      },
    },
  };
}
