import * as Sentry from "@sentry/react-native";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { useSignedInAccount } from "../account/api";
import type { ReadyAccount } from "../groups/api";
import { useDeleteMemory } from "../memories/api";
import { useRememberMessage, useRememberRequest } from "../memories/remember";
import {
  EMPTY_LEDGER,
  ledgerState,
  requestOf,
  startedEntry,
  type RememberEntry,
  type RememberLedger,
} from "./remember-row";

/**
 * Remember this for the chat on screen (P3-18): what the app has asked for
 * since the chat opened, kept above the long-press menu so a request goes on
 * when the menu closes, and the menu shows its state when it opens again.
 */
export type Remember = {
  readonly account: ReadyAccount;
  readonly ledger: RememberLedger;
  /** Asks for a memory from one message. */
  start(messageId: string): void;
  /**
   * Takes back the message's memory: it is deleted, and the row returns to Remember this. `requestId` is
   * null for a memory that was already there when the message was asked about.
   */
  undo(messageId: string, requestId: string | null, memoryId: string): void;
};

/** Null without a signed-in account: nothing can be remembered then. */
export const RememberContext = createContext<Remember | null>(null);

/**
 * Keeps one request's read mounted, so its memory is read under the message
 * when the request ends even after the menu is gone.
 */
function RequestWatch(props: r<{ account: ReadyAccount; requestId: string }>) {
  useRememberRequest(props.account, props.requestId);
  return null;
}

function trackedIds(ledger: RememberLedger): readonly string[] {
  const ids = new Set<string>();
  for (const entry of ledger.values()) {
    const id = requestOf(entry);
    if (id !== null) ids.add(id);
  }
  return [...ids];
}

type HostProps = {
  account: ReadyAccount;
  chatKey: string;
  onChange: (remember: Remember) => void;
};

/**
 * The asks and their requests. It is mounted only with a signed-in account,
 * beside the timeline rather than above it (as the memories' reader is), so
 * the timeline stays mounted when the account becomes ready.
 */
function RememberHost(props: r<HostProps>) {
  const { account, chatKey, onChange } = props;
  const [ledger, change] = useReducer(ledgerState, EMPTY_LEDGER);
  const ask = useRememberMessage(account);
  const remove = useDeleteMemory(account);
  const start = useCallback(
    (messageId: string) => {
      change({ kind: "set", messageId, entry: { step: "starting" } });
      void ask.mutateAsync({ chatKey, sourceMessageId: messageId }).then(
        (started) =>
          change({ kind: "set", messageId, entry: startedEntry(started) }),
        (error: unknown) => {
          Sentry.captureException(error);
          change({
            kind: "set",
            messageId,
            entry: { step: "failed", text: "Couldn't save. Try again" },
          });
        },
      );
    },
    [ask.mutateAsync, chatKey],
  );
  const undo = useCallback(
    (messageId: string, requestId: string | null, memoryId: string) => {
      // A failed undo returns to the saved row with its note: the request's, or the memory that was already there.
      const failed: RememberEntry =
        requestId === null
          ? { step: "saved", memoryId, undoFailed: true }
          : { step: "undo_failed", requestId };
      change({
        kind: "set",
        messageId,
        entry: { step: "undoing", requestId },
      });
      void remove.mutateAsync(memoryId).then(
        (outcome) =>
          change(
            outcome === "unavailable"
              ? { kind: "set", messageId, entry: failed }
              : { kind: "clear", messageId },
          ),
        (error: unknown) => {
          Sentry.captureException(error);
          change({ kind: "set", messageId, entry: failed });
        },
      );
    },
    [remove.mutateAsync],
  );
  const value = useMemo(
    () => ({ account, ledger, start, undo }),
    [account, ledger, start, undo],
  );
  useEffect(() => {
    onChange(value);
  }, [value]);
  return (
    <>
      {trackedIds(ledger).map((requestId: string) => (
        <RequestWatch key={requestId} account={account} requestId={requestId} />
      ))}
    </>
  );
}

/** Gives the long-press menu Remember this for the chat; see `RememberHost`. */
export function RememberProvider(
  props: r<{ chatKey: string; children: ReactNode }>,
) {
  // The signed-in account keeps one identity until the user changes, so the host's effect does not run again on every render.
  const account = useSignedInAccount();
  const [remember, setRemember] = useState<Remember | null>(null);
  return (
    <RememberContext value={account === null ? null : remember}>
      {account !== null && (
        <RememberHost
          account={account}
          chatKey={props.chatKey}
          onChange={setRemember}
        />
      )}
      {props.children}
    </RememberContext>
  );
}
