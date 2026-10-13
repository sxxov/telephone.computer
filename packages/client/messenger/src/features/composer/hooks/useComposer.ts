import type { LocalConnection } from "@common/contracts/connector";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import {
  canonicalChatKey,
  type CanonicalChatRef,
  type SourceMessageRef,
  type SourceNetwork,
} from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useLayoutEffect } from "react";
import type { DraftStore } from "../../../data/drafts";
import { useReadModel } from "../../../native/context";
import { replySource, useDeliveryNote, useDraft, useOutbox } from "../api";
import { sendState, type SendState } from "../send-state";

/** The composer of one chat: its draft, its latest send and what it can do. */
export type ComposerModel = {
  readonly network: SourceNetwork;
  readonly text: string;
  readonly replyTo: r<SourceMessageRef> | null;
  readonly state: SendState;
  readonly canSend: boolean;
  /** Only WhatsApp chats send from this app yet (U04). */
  readonly sends: boolean;
  readonly replyProblem: string | null;
  setText(text: string): void;
  send(): void;
  /** Delivers a waiting send now, under its own command id. */
  retry(): void;
  selectReply(event: r<TimelineEvent>): void;
  cancelReply(): void;
};

type ComposerInput = {
  drafts: DraftStore;
  connection: LocalConnection;
  chat: CanonicalChatRef;
  /** The group view the chat is open in; null in All Chats or a filter. */
  groupId: string | null;
};

function replyProblem(
  status: "idle" | "pending" | "success" | "error",
  source: r<SourceMessageRef> | null | undefined,
): string | null {
  if (status === "error") return "Could not read that message. Try again.";
  return status === "success" && source === null
    ? "That message can no longer be replied to."
    : null;
}

/**
 * One draft per owner and chat across group views (C56); the connection id
 * is the owner. Sending is explicit, and a waiting send is delivered again
 * under its own command id when the chat opens.
 */
export function useComposer(input: r<ComposerInput>): ComposerModel {
  const { drafts, connection, chat, groupId } = input;
  const owner = connection.connectionId;
  const chatKey = canonicalChatKey(chat);
  const readModel = useReadModel();
  const outbox = useOutbox(drafts);
  const draft = useDraft(drafts, owner, chat);
  const note = useDeliveryNote(outbox, owner, chat);
  // A group view binds suggestions; the draft text and revision stay.
  useLayoutEffect(() => {
    drafts.selectGroup(owner, chat, groupId);
  }, [drafts, owner, chatKey, groupId]);
  useEffect(() => {
    void outbox.deliver(owner, chat, connection);
  }, [outbox, owner, chatKey, connection.generation]);
  const reply = useMutation({
    mutationFn: async (event: r<TimelineEvent>) =>
      replySource(
        chat,
        event.messageId,
        await readModel.bridge.readReplyTarget({
          network: connection.network,
          connectionId: connection.connectionId,
          generation: connection.generation,
          accountId: chat.accountId,
          conversationId: chat.conversationId,
          messageId: event.messageId,
          ...(event.partId === "" ? {} : { partId: event.partId }),
        }),
      ),
    onSuccess: (source: r<SourceMessageRef> | null) => {
      if (source !== null) drafts.setReply(owner, chat, source);
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
  const sends = chat.network === "whatsapp";
  return {
    network: chat.network,
    text: draft.text,
    replyTo: draft.replyTo ?? null,
    state: sendState(draft, note),
    canSend: sends && drafts.canSend(owner, chat),
    sends,
    replyProblem: replyProblem(reply.status, reply.data),
    setText: (text: string) => void drafts.setText(owner, chat, text),
    send: () => void outbox.send(owner, chat, connection),
    retry: () => void outbox.deliver(owner, chat, connection),
    selectReply: (event: r<TimelineEvent>) => reply.mutate(event),
    cancelReply: () => {
      reply.reset();
      drafts.setReply(owner, chat, null);
    },
  };
}
