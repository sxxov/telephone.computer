import type {
  ChatSummary,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import type { SourceNetwork } from "@common/contracts/source";
import type { NativeBridgeModule } from "../../../packages/client/messenger/src/native/bridge";

export type Connection = {
  network: SourceNetwork;
  connectionId: string;
  generation: string;
};

export function connection(
  network: SourceNetwork,
  generation = "g".repeat(48),
): Connection {
  return {
    network,
    connectionId: `${network[0] ?? "c"}`.repeat(48),
    generation,
  };
}

export function chatKeyOf(index: number): string {
  return index.toString(16).padStart(64, "0");
}

const BASE = Date.parse("2026-10-01T00:00:00.000Z");

export function message(
  sequence: number,
  overrides: r<Partial<TimelineEvent>> = {},
): TimelineEvent {
  return {
    sequence: String(sequence),
    messageId: `message-${String(sequence)}`,
    partId: "",
    senderId: "peer",
    sentAt: new Date(BASE + sequence * 60_000).toISOString(),
    text: `text ${String(sequence)}`,
    edited: false,
    removed: false,
    replyTo: null,
    media: null,
    ...overrides,
  };
}

/** A chat whose newest message was sent `minute` minutes after the base. */
export function chat(
  network: SourceNetwork,
  index: number,
  minute: number | null,
): ChatSummary {
  return {
    chatKey: chatKeyOf(index),
    network,
    accountId: "account",
    conversationId: `chat-${String(index)}`,
    title: `Chat ${String(index)}`,
    avatar: null,
    unreadCount: 0,
    lastEvent: minute === null ? null : message(minute),
  };
}

// Fixed-width ISO times order as text; a chat without a message sorts last.
function position(summary: r<ChatSummary>): string {
  return `${summary.lastEvent?.sentAt ?? ""}|${summary.chatKey}`;
}

export type NativeCall = {
  network: string;
  method: string;
  request: Record<string, unknown>;
};

/**
 * A phone's read model behind the native module: chats per network, newest
 * first, and each chat's messages, newest first. It pages like the Go
 * runtime and refuses a handle that is not the open connection.
 */
export class FakeDevice {
  readonly calls: NativeCall[] = [];
  readonly open = new Map<SourceNetwork, Connection>();
  readonly chats = new Map<SourceNetwork, ChatSummary[]>();
  readonly timelines = new Map<string, TimelineEvent[]>();
  #listener: ((event: r<{ change: unknown }>) => void) | undefined;

  readonly native: NativeBridgeModule = {
    call: async (network: string, method: string, request: string) => {
      const parsed = JSON.parse(request) as Record<string, unknown>;
      this.calls.push({ network, method, request: parsed });
      const handle = this.open.get(network as SourceNetwork);
      if (
        handle === undefined ||
        handle.connectionId !== parsed.connectionId ||
        handle.generation !== parsed.generation
      )
        throw new Error("stale or foreign local connector handle");
      return JSON.stringify(
        method === "listChats"
          ? this.#listChats(network as SourceNetwork, parsed)
          : this.#readTimeline(parsed),
      );
    },
    addListener: (_event: "onReadModelChange", listener) => {
      this.#listener = listener;
      return {
        remove: () => {
          this.#listener = undefined;
        },
      };
    },
  };

  /** Delivers one onReadModelChange payload as the native module would. */
  emit(change: unknown): void {
    this.#listener?.({ change: JSON.stringify(change) });
  }

  listening(): boolean {
    return this.#listener !== undefined;
  }

  callsFor(method: string, match: r<Record<string, unknown>> = {}) {
    return this.calls.filter(
      (call: r<NativeCall>) =>
        call.method === method &&
        Object.entries(match).every(
          ([key, value]: readonly [string, unknown]) =>
            call.request[key] === value,
        ),
    );
  }

  /**
   * A network's chats as the runtime orders them: newest message time first,
   * then chat key; chats without a message last.
   */
  order(network: SourceNetwork): ChatSummary[] {
    return [...(this.chats.get(network) ?? [])].sort(
      (left: r<ChatSummary>, right: r<ChatSummary>) =>
        position(right).localeCompare(position(left)),
    );
  }

  // Like the runtime's, a cursor is the position of the last chat returned,
  // so a read after it is exact however chats moved since.
  #listChats(network: SourceNetwork, request: r<Record<string, unknown>>) {
    const cursor = typeof request.cursor === "string" ? request.cursor : null;
    const after = this.order(network).filter(
      (summary: r<ChatSummary>) =>
        cursor === null || position(summary) < cursor,
    );
    const chats = after.slice(0, Number(request.limit));
    const last = chats.at(-1);
    return {
      chats,
      nextCursor:
        after.length > chats.length && last !== undefined
          ? position(last)
          : null,
    };
  }

  #readTimeline(request: r<Record<string, unknown>>) {
    const chatKey = String(request.chatKey);
    const before =
      request.beforeSeq === undefined
        ? null
        : BigInt(String(request.beforeSeq));
    const older = (this.timelines.get(chatKey) ?? []).filter(
      (event: r<TimelineEvent>) =>
        before === null || BigInt(event.sequence) < before,
    );
    const events = older.slice(0, Number(request.limit));
    const last = events.at(-1);
    return {
      chatKey,
      events,
      nextBeforeSeq:
        older.length > events.length && last !== undefined
          ? last.sequence
          : null,
    };
  }
}
