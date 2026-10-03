import {
  canonicalChatKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";

export interface ComposerDraft {
  text: string;
  revision: number;
  activeGroupId: string | null;
  viewRevision: number;
}

export interface DraftTicket {
  draftKey: string;
  groupId: string;
  draftRevision: number;
  viewRevision: number;
}

export class DraftStore {
  #drafts = new Map<string, ComposerDraft>();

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
      : { ...draft };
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
    this.#drafts.set(key, next);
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
    this.#drafts.set(key, next);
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
    this.#drafts.set(ticket.draftKey, next);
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
