import { digest } from "@server/common/platform/digest";

// A sender is stored as a digest of its chat and its network sender id (P2-04),
// so the tenant DB never holds a network's sender id. A memory's speaker and
// subject refs are the same digests (P3-04): they join to
// `source_messages.sender_ref` and name one sender alike in every window,
// commit and search of the chat. Extraction shows senders by short refs (p1,
// p2, …), which resolve to these digests for the commit.

const SENDER_REF_DOMAIN = "sender_ref.v1";

/** The stored identity of one sender of a chat. */
export function senderRef(chatKey: string, senderId: string): string {
  return digest(SENDER_REF_DOMAIN, [chatKey, senderId]);
}

/** A participant as an `extract_window` call lists it. */
export type ParticipantEntry = { id: string; name: string; self: boolean };

/** A window's participants: the device's list, its senders and the owner's own sender ids. */
type WindowParticipants = {
  chatKey: string;
  /** Display names by sender id, as the device sent them. */
  names: ReadonlyMap<string, string>;
  self: ReadonlySet<string>;
  messages: readonly r<{ senderId: string }>[];
};

/** A window's participants under refs made on first use, and the stored sender ref of each ref. */
export class ParticipantRefs {
  /** Ref → stored sender ref, for every ref made. */
  readonly stored = new Map<string, string>();
  readonly #refs = new Map<string, string>();
  readonly #senders: ReadonlyMap<string, string>;
  readonly #window: r<WindowParticipants>;

  constructor(window: r<WindowParticipants>) {
    this.#window = window;
    const ids = new Set([
      ...window.names.keys(),
      ...window.self,
      ...window.messages.map((message) => message.senderId),
    ]);
    this.#senders = new Map(
      [...ids].map((id: string) => [senderRef(window.chatKey, id), id]),
    );
  }

  /** The participant entry of a sender, under its ref. */
  of(senderId: string): ParticipantEntry {
    let ref = this.#refs.get(senderId);
    if (ref === undefined) {
      ref = `p${this.#refs.size + 1}`;
      this.#refs.set(senderId, ref);
      this.stored.set(ref, senderRef(this.#window.chatKey, senderId));
    }
    return {
      id: ref,
      name: this.#window.names.get(senderId) ?? "",
      self: this.#window.self.has(senderId),
    };
  }

  /** The entry of a stored sender ref that names one of the window's participants. */
  known(stored: string | null): ParticipantEntry | undefined {
    const senderId = stored === null ? undefined : this.#senders.get(stored);
    return senderId === undefined ? undefined : this.of(senderId);
  }
}
