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
import { useEffect, useLayoutEffect, useMemo } from "react";
import type { DraftAttachment, DraftStore } from "../../../data/drafts";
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
  useOutbox,
  useSendCapability,
} from "../api";
import { attach, type AttachChoice } from "../attachment";
import { composerCapability } from "../capability";
import { devicePickers } from "../pickers";
import { quickSend, type QuickSendSteps } from "../quick-send";
import { sendState, type SendState } from "../send-state";

/** The composer of one chat: its draft, its latest send and what it can do. */
export type ComposerModel = {
  readonly network: SourceNetwork;
  readonly text: string;
  readonly replyTo: r<SourceMessageRef> | null;
  readonly state: SendState;
  /** The platform policy's line for the chat's account (a rate limit, a ban, a quiet source); null when it is fine (C130). */
  readonly accountNotice: AccountNotice | null;
  readonly canSend: boolean;
  /** The chat takes messages from this app: the runtime's read of its room features and login (M15). */
  readonly sends: boolean;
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
  cancelReply(): void;
  /** Sends a text as a reply to a message in one tap: the inline group's send button (C137). */
  sendReply(event: r<TimelineEvent>, text: string): void;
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

/** The inline group's send button: a quick send, reported to Sentry when it fails. */
function useQuickSend(steps: r<QuickSendSteps>) {
  return useMutation({
    mutationFn: (input: r<{ event: TimelineEvent; text: string }>) =>
      quickSend(steps, input.event, input.text),
    onError: (error: unknown) => Sentry.captureException(error),
  });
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
  const accounts = useMemo(
    () => [{ connection, accountId: chat.accountId }],
    [connection, chat.accountId],
  );
  const [account] = useAccountStatuses(accounts);
  // A group view binds suggestions; the draft text and revision stay.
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
  const capability = useSendCapability(connection, chatKey, chat);
  const taken = useMemo(() => composerCapability(capability), [capability]);
  const quick = useQuickSend({
    canReply: taken.canReply,
    readReply,
    setReply: (source) => drafts.setReply(owner, chat, source),
    setText: (text: string) => drafts.setText(owner, chat, text),
    send: () => outbox.send(owner, chat, connection),
  });
  const { sends } = taken;
  return {
    network: chat.network,
    text: draft.text,
    replyTo: draft.replyTo ?? null,
    state: sendState(draft, note, account?.state),
    accountNotice: accountNotice(chat.network, account, Date.now()),
    canSend: sends && drafts.canSend(owner, chat),
    sends,
    canReply: taken.canReply,
    attachChoices: taken.attachChoices,
    replyProblem: replyProblem(
      quick.status === "error" ? "error" : reply.status,
      reply.data,
    ),
    attachment: draft.attachment ?? null,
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
    cancelReply: () => {
      reply.reset();
      drafts.setReply(owner, chat, null);
    },
    sendReply: (event: r<TimelineEvent>, text: string) =>
      quick.mutate({ event, text }),
  };
}
