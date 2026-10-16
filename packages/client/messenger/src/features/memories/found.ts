import type { MemoryView } from "@common/contracts/http/memory-view";
import type { SourceNetwork } from "@common/contracts/source";
import type { Citation, InvalidationReason } from "./requests";

// A memory as the server placed it for the person reading it (P3-20): whose it is, which of their chats it is
// from and which Space shares it. Search and Sources both read memories this way.

/** Whose memory it is: the person's own, or another member's, who `tenantId` names for the Sources read. */
export type FoundOwner =
  | { readonly kind: "own" }
  | {
      readonly kind: "member";
      readonly tenantId: string;
      readonly name: string;
    };

export type FoundMemory = {
  readonly id: string;
  readonly text: string;
  readonly sourceStartAt: string;
  readonly sourceEndAt: string;
  readonly status: "active" | "superseded" | "invalidated";
  readonly supersededBy: readonly string[];
  /** The first replacement still in use, with its text; null while none is. */
  readonly replacedBy: {
    readonly id: string;
    readonly text: string;
  } | null;
  readonly reasons: readonly InvalidationReason[];
  readonly owner: FoundOwner;
  /**
   * The person's own chat of the memory's conversation, when they have one; the network is all the server
   * knows of a chat otherwise (chat names stay on the phones).
   */
  readonly chat: {
    readonly key: string | null;
    readonly network: SourceNetwork | null;
  };
  /** The Space that shares the memory's chat; null when none does. */
  readonly space: { readonly id: string; readonly name: string } | null;
  readonly citations: readonly Citation[];
};

/** The owner as the app holds it. */
export function foundOwner(owner: r<MemoryView["owner"]>): FoundOwner {
  return owner.kind === "own"
    ? { kind: "own" }
    : { kind: "member", tenantId: owner.tenantId, name: owner.name };
}

/** Declared fields only (target section 8). */
export function foundMemory(view: r<MemoryView>): FoundMemory {
  return {
    id: view.id,
    text: view.text,
    sourceStartAt: view.sourceStartAt,
    sourceEndAt: view.sourceEndAt,
    status: view.status,
    supersededBy: [...view.supersededBy],
    replacedBy:
      view.replacedBy === null
        ? null
        : { id: view.replacedBy.id, text: view.replacedBy.text },
    reasons: [...view.reasons],
    owner: foundOwner(view.owner),
    chat: { key: view.chat.key, network: view.chat.network },
    space:
      view.space === null ? null : { id: view.space.id, name: view.space.name },
    citations: view.citations.map((citation: r<Citation>) => ({
      sourceMessageId: citation.sourceMessageId,
      sentAt: citation.sentAt,
    })),
  };
}
