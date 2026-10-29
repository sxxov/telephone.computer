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
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type {
  ComposerDraft,
  DraftAttachment,
  DraftStore,
} from "../../../data/drafts";
import { useReadModel } from "../../../native/context";
import type { ReadModel } from "../../../native/read-model";
import {
  accountNotice,
  type AccountNotice,
} from "../../connections/account-status";
import { useAccountStatuses } from "../../connections/account-status-api";
import {
  replySource,
  useDeliveryNote,
  useDraft,
  useLiveSend,
  useOutbox,
  useSendCapability,
} from "../api";
import { attach, type AttachChoice } from "../attachment";
import { composerCapability } from "../capability";
import { devicePickers } from "../pickers";
import type { LiveSend } from "../live-send";
import { inFlight, sendState, type SendState } from "../send-state";
import { useQueuedNotice } from "./useQueuedNotice";

/** The composer of one chat: its draft, its latest send and what it can do. */
export type ComposerModel = {
  readonly network: SourceNetwork;
  readonly text: string;
  readonly replyTo: r<SourceMessageRef> | null;
  readonly state: SendState;
  /** The chat's latest send as this run knows it, for its bubble from the tap on; null when none was started here. */
  readonly live: r<LiveSend> | null;
  /** The notice for a send waiting for the network is up: it came up after the wait had held, and stays at least its minimum (a hand-over to the connector is not a wait). */
  readonly queuedHeld: boolean;
  /** The platform policy's line for the chat's account (a rate limit, a ban, a quiet source); null when it is fine (C130). */
  readonly accountNotice: AccountNotice | null;
  readonly canSend: boolean;
  /** The chat takes messages from this app: the runtime's read of its room features and login (M15). */
  readonly sends: boolean;
  /** The runtime has answered what the chat takes: until then the composer draws as it will for a chat that takes messages (OWN-6). */
  readonly known: boolean;
  /** The chat takes a reply to one of its messages. */
  readonly canReply: boolean;
  /** What the attach menu offers: the kinds of attachment the chat takes. */
  readonly attachChoices: readonly AttachChoice[];
  readonly replyProblem: string | null;
  /** The photo, file or place the next send carries; its text is the caption. */
  readonly attachment: r<DraftAttachment> | null;
  /** Why the last attach did not give an attachment; null when nothing is wrong. */
  readonly attachProblem: string | null;
  setText(text: string): void;
  attach(choice: AttachChoice): void;
  removeAttachment(): void;
  send(): void;
  /** Delivers a waiting send now, under its own command id. */
  retry(): void;
  selectReply(event: r<TimelineEvent>): void;
  /** How many times the field was asked to take the keyboard (a swipe to reply quotes a message and puts the person in the field, C150). */
  readonly focusAsks: number;
  askFocus(): void;
  /** Keeps the lines the draft's text was read to be, so the draft opens at its true height (`ComposerDraft.lines`). */
  noteLines(read: r<NonNullable<ComposerDraft["lines"]>>): void;
  cancelReply(): void;
  /**
   * Puts a suggestion in the field as a reply to its message (the inline
   * group's "into the input" button, R3-27): the draft takes the reply link
   * where the chat takes replies, and the text. Sending stays an explicit tap.
   */
  fillReply(event: r<TimelineEvent>, text: string): void;
};

type ComposerInput = {
  drafts: DraftStore;
  connection: LocalConnection;
  chat: CanonicalChatRef;
  /** The Space the chat is assigned to; null when it is in none. */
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

/** How many times the field was asked to take the keyboard, and the ask. */
function useFocusAsks() {
  const [focusAsks, setFocusAsks] = useState(0);
  return {
    focusAsks,
    askFocus: () => setFocusAsks((asks: number) => asks + 1),
  };
}

/** What keeps the lines a draft's text was read to be, with the draft. */
function lineNoter(
  drafts: r<DraftStore>,
  owner: string,
  chat: r<CanonicalChatRef>,
) {
  return (read: r<NonNullable<ComposerDraft["lines"]>>) =>
    void drafts.setLinesRead(owner, chat, read);
}

function attachProblemOf(
  status: "idle" | "pending" | "success" | "error",
  result: r<Awaited<ReturnType<typeof attach>>> | undefined,
): string | null {
  if (status === "error") return "Could not open that. Try again.";
  return result?.kind === "problem" ? result.problem : null;
}

/** Reads a message of the chat as a reply target, through the bridge. */
function replyReader(
  readModel: ReadModel,
  connection: r<LocalConnection>,
  chat: r<CanonicalChatRef>,
) {
  return async (event: r<TimelineEvent>) =>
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
    );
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
  const live = useLiveSend(outbox, owner, chat);
  const accounts = useMemo(
    () => [{ connection, accountId: chat.accountId }],
    [connection, chat.accountId],
  );
  const [account] = useAccountStatuses(accounts);
  // The chat's Space binds suggestions; the draft text and revision stay.
  useLayoutEffect(() => {
    drafts.selectGroup(owner, chat, groupId);
  }, [drafts, owner, chatKey, groupId]);
  useEffect(() => {
    void outbox.deliver(owner, chat, connection);
  }, [outbox, owner, chatKey, connection.generation]);
  const readReply = replyReader(readModel, connection, chat);
  const reply = useMutation({
    mutationFn: readReply,
    onSuccess: (source: r<SourceMessageRef> | null) => {
      if (source !== null) drafts.setReply(owner, chat, source);
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
  const attaching = useMutation({
    mutationFn: (choice: AttachChoice) => attach(choice, devicePickers),
    onSuccess: (result: r<Awaited<ReturnType<typeof attach>>>) => {
      if (result.kind === "attached")
        drafts.setAttachment(owner, chat, result.attachment);
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
  const focus = useFocusAsks();
  const { capability, isKnown } = useSendCapability(connection, chatKey, chat);
  const taken = useMemo(() => composerCapability(capability), [capability]);
  const { sends } = taken;
  const state = sendState(draft, note, account?.state);
  const queuedHeld = useQueuedNotice(state);
  // A send in flight has taken the field's text and attachment: the field is clear in the frame of the tap, and its message is a bubble.
  const sent = inFlight(draft);
  return {
    network: chat.network,
    text: sent ? "" : draft.text,
    replyTo: draft.replyTo ?? null,
    state,
    live,
    queuedHeld,
    accountNotice: accountNotice(chat.network, account, Date.now()),
    // Until the runtime answers what the chat takes, Send is drawn as it will be for a chat that takes messages (a draft is there at the first frame, and Send does not change after it, OWN-6).
    canSend: (sends || !isKnown) && drafts.canSend(owner, chat),
    sends,
    known: isKnown,
    canReply: taken.canReply,
    attachChoices: taken.attachChoices,
    replyProblem: replyProblem(reply.status, reply.data),
    attachment: sent ? null : (draft.attachment ?? null),
    attachProblem: attachProblemOf(attaching.status, attaching.data),
    setText: (text: string) => void drafts.setText(owner, chat, text),
    attach: (choice: AttachChoice) => attaching.mutate(choice),
    removeAttachment: () => {
      attaching.reset();
      drafts.setAttachment(owner, chat, null);
    },
    send: () => void outbox.send(owner, chat, connection),
    retry: () => void outbox.deliver(owner, chat, connection),
    selectReply: (event: r<TimelineEvent>) => reply.mutate(event),
    ...focus,
    noteLines: lineNoter(drafts, owner, chat),
    cancelReply: () => {
      reply.reset();
      drafts.setReply(owner, chat, null);
    },
    fillReply: (event: r<TimelineEvent>, text: string) => {
      if (taken.canReply && !event.removed) reply.mutate(event);
      void drafts.setText(owner, chat, text);
    },
  };
}
