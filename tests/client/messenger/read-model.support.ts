import type {
  ChatSummary,
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import type { ReadSendCapabilityResponse } from "@common/contracts/native/send";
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
    fromMe: false,
    status: null,
    sentAt: new Date(BASE + sequence * 60_000).toISOString(),
    text: `text ${String(sequence)}`,
    edited: false,
    removed: false,
    replyTo: null,
    media: null,
    mediaKind: null,
    mediaName: null,
    mediaSize: null,
    mediaDurationMs: null,
    ...overrides,
  };
}

/** What reads the page after a message: the fake device's cursor, opaque to the app (the real one is time and sequence). */
export function cursorOf(event: r<TimelineEvent>): string {
  return `${String(Date.parse(event.sentAt))}/${event.sequence}`;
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
    titleNote: null,
    avatar: null,
    unreadCount: 0,
    lastEvent: minute === null ? null : message(minute),
    kind: "direct",
    lastSender: null,
    memberCount: null,
    muted: false,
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
  /** Source users the runtime knows, by user id. */
  readonly profiles = new Map<string, Profile>();
  /** What each network's media cache holds; none is empty. */
  readonly cacheSizes = new Map<
    SourceNetwork,
    { bytes: number; files: number }
  >();
  /** Linked accounts' own names, by `network:accountId`. */
  readonly accountProfiles = new Map<
    string,
    { phone: string | null; handle: string | null; name: string | null }
  >();
  /** What each chat takes from the app, by `network:accountId:conversationId`; a chat not listed takes nothing. */
  readonly capabilities = new Map<string, ReadSendCapabilityResponse>();
  /**
   * Reads other support files answer: each is asked first, with the method and
   * its request, and answers undefined for a call it does not know.
   */
  readonly extensions: ((
    method: string,
    network: string,
    request: r<Record<string, unknown>>,
  ) => unknown)[] = [];
  /** Matches per search page, and index entries one search read examines. */
  searchPage = 2;
  searchScanMax = 4;
  searchIndexing = false;
  /** Each media handle's answers, in turn; a read past the last repeats it. */
  readonly media = new Map<string, Record<string, unknown>[]>();
  #listener: ((event: r<{ change: unknown }>) => void) | undefined;
  #mediaListener: ((event: r<{ change: unknown }>) => void) | undefined;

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
      const extended = this.#extended(method, network, parsed);
      if (extended !== undefined) return JSON.stringify(extended);
      if (method === "searchMessages")
        return JSON.stringify(
          this.#searchMessages(network as SourceNetwork, parsed),
        );
      if (method === "getProfiles")
        return JSON.stringify(this.#getProfiles(parsed));
      if (method === "readMedia")
        return JSON.stringify(this.#readMedia(parsed));
      if (method === "readMessages")
        return JSON.stringify(this.#readMessages(parsed));
      if (method === "countMutedChats")
        return JSON.stringify({
          muted: (this.chats.get(network as SourceNetwork) ?? []).filter(
            (summary: r<ChatSummary>) => summary.muted,
          ).length,
        });
      if (method === "readMediaCacheSize")
        return JSON.stringify(
          this.cacheSizes.get(network as SourceNetwork) ?? {
            bytes: 0,
            files: 0,
          },
        );
      const account = this.#accountRead(method, network, parsed);
      if (account !== undefined) return JSON.stringify(account);
      return JSON.stringify(
        method === "listChats"
          ? this.#listChats(network as SourceNetwork, parsed)
          : this.#readTimeline(parsed),
      );
    },
    addListener: (
      event:
        | "onReadModelChange"
        | "onSyncStatusChange"
        | "onSetupStatusChange"
        | "onMetaLoginStep"
        | "onMediaChange",
      listener: r<(event: r<{ change: unknown }>) => void>,
    ) => {
      if (event === "onMediaChange") {
        this.#mediaListener = listener;
        return {
          remove: () => {
            this.#mediaListener = undefined;
          },
        };
      }
      if (event !== "onReadModelChange") return { remove: () => undefined };
      this.#listener = listener;
      return {
        remove: () => {
          this.#listener = undefined;
        },
      };
    },
  };

  /** What a support file's extension answers, or undefined when none knows the call. */
  #extended(
    method: string,
    network: string,
    request: r<Record<string, unknown>>,
  ): unknown {
    for (const extension of this.extensions) {
      const answer = extension(method, network, request);
      if (answer !== undefined) return answer;
    }
    return undefined;
  }

  /** The answer to a read of one account or chat, or undefined for another call. */
  #accountRead(
    method: string,
    network: string,
    parsed: r<Record<string, unknown>>,
  ): unknown {
    if (method === "readSendCapability")
      return (
        this.capabilities.get(
          `${network}:${String(parsed.accountId)}:${String(parsed.conversationId)}`,
        ) ?? { canSend: false, canReply: false, attachmentKinds: [] }
      );
    if (method === "readAccountProfile")
      return (
        this.accountProfiles.get(`${network}:${String(parsed.accountId)}`) ?? {
          phone: null,
          handle: null,
          name: null,
        }
      );
    return undefined;
  }

  /** Delivers one onReadModelChange payload as the native module would. */
  emit(change: unknown): void {
    this.#listener?.({ change: JSON.stringify(change) });
  }

  listening(): boolean {
    return this.#listener !== undefined;
  }

  /** Delivers one onMediaChange payload as the native module would. */
  emitMedia(change: unknown): void {
    this.#mediaListener?.({ change: JSON.stringify(change) });
  }

  // Like the runtime's: each read answers how the download stands.
  #readMedia(request: r<Record<string, unknown>>) {
    const answers = this.media.get(String(request.handle)) ?? [];
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    return answer ?? { state: "loading", uri: null, mime: null, code: null };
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

  // Like the runtime's index, a search examines candidates newest first (here
  // every message holding the query's first character) and keeps those that
  // hold the whole query; a read stops at a page or at its scan budget.
  #searchMessages(network: SourceNetwork, request: r<Record<string, unknown>>) {
    const query = String(request.query).toLowerCase();
    const before =
      request.cursor === undefined ? null : BigInt(String(request.cursor));
    const candidates = (this.chats.get(network) ?? [])
      .filter(
        (summary: r<ChatSummary>) =>
          request.chatKey === undefined || summary.chatKey === request.chatKey,
      )
      .flatMap((summary: r<ChatSummary>) =>
        (this.timelines.get(summary.chatKey) ?? [])
          .filter(
            (event: r<TimelineEvent>) =>
              event.text.toLowerCase().includes(query.slice(0, 1)) &&
              (before === null || BigInt(event.sequence) < before),
          )
          .map((event: r<TimelineEvent>) => ({
            chatKey: summary.chatKey,
            accountId: summary.accountId,
            conversationId: summary.conversationId,
            title: summary.title,
            event,
          })),
      )
      .sort((left, right) =>
        BigInt(right.event.sequence) > BigInt(left.event.sequence) ? 1 : -1,
      );
    const matches = [];
    let scanned = 0;
    for (const candidate of candidates) {
      if (matches.length === this.searchPage || scanned === this.searchScanMax)
        break;
      scanned += 1;
      if (candidate.event.text.toLowerCase().includes(query))
        matches.push(candidate);
    }
    const last = candidates[scanned - 1];
    return {
      matches,
      nextCursor:
        scanned < candidates.length && last !== undefined
          ? last.event.sequence
          : null,
      indexing: this.searchIndexing,
    };
  }

  // Like the runtime's: the known refs, each once, in the order first asked.
  #getProfiles(request: r<Record<string, unknown>>) {
    const refs = [...new Set(request.refs as readonly string[])];
    return {
      profiles: refs.flatMap((ref: string) => {
        const profile = this.profiles.get(ref);
        return profile === undefined ? [] : [profile];
      }),
    };
  }

  // Like the runtime's: the newest part of each named message in the chat, newest first.
  #readMessages(request: r<Record<string, unknown>>) {
    const wanted = new Set(request.messageIds as readonly string[]);
    const seen = new Set<string>();
    const events = (this.timelines.get(String(request.chatKey)) ?? []).filter(
      (event: r<TimelineEvent>) => {
        if (!wanted.has(event.messageId) || seen.has(event.messageId))
          return false;
        seen.add(event.messageId);
        return true;
      },
    );
    return { events };
  }

  /** The timeline in the order the messages were sent: by time, then by sequence, newest first (C150). */
  #readTimeline(request: r<Record<string, unknown>>) {
    const chatKey = String(request.chatKey);
    const [beforeTime = "", beforeSequence = ""] =
      request.before === undefined ? [] : String(request.before).split("/");
    const inOrder = [...(this.timelines.get(chatKey) ?? [])].sort(
      (left: r<TimelineEvent>, right: r<TimelineEvent>) =>
        Date.parse(right.sentAt) - Date.parse(left.sentAt) ||
        Number(BigInt(right.sequence) - BigInt(left.sequence)),
    );
    const older = inOrder.filter(
      (event: r<TimelineEvent>) =>
        request.before === undefined ||
        Date.parse(event.sentAt) < Number(beforeTime) ||
        (Date.parse(event.sentAt) === Number(beforeTime) &&
          BigInt(event.sequence) < BigInt(beforeSequence)),
    );
    const events = older.slice(0, Number(request.limit));
    const last = events.at(-1);
    return {
      chatKey,
      events,
      nextBefore:
        older.length > events.length && last !== undefined
          ? cursorOf(last)
          : null,
    };
  }
}
