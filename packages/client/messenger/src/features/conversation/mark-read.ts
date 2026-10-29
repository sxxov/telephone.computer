import type { LocalConnection } from "@common/contracts/connector";
import type {
  MarkChatReadRequest,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import * as Sentry from "@sentry/react-native";
import { useEffect, useMemo } from "react";
import { useReadModel } from "../../native/context";

/** What marks a chat read on this phone: the chat on its connection. */
function markReadRequest(
  connection: r<LocalConnection>,
  chatKey: string,
): MarkChatReadRequest {
  return {
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chatKey,
  };
}

/**
 * Marks the open chat read on this phone when it opens and whenever a newer message is in it (one that arrives while it
 * is open, or one the user sends), as in any chat app (C150): the chats list's unread count clears, and a message that
 * arrives under an open chat never counts. The phone moves its read position and hints the chat's change, which the list
 * reads again. A chat with no message yet has nothing to read.
 */
export function useMarkChatRead(
  connection: r<LocalConnection>,
  chatKey: string,
  events: readonly r<TimelineEvent>[],
): void {
  const readModel = useReadModel();
  const newest = events.at(-1)?.sequence ?? null;
  const request = useMemo(
    () => (newest === null ? null : markReadRequest(connection, chatKey)),
    [connection, chatKey, newest],
  );
  useEffect(() => {
    if (request === null) return;
    readModel.bridge
      .markChatRead(request)
      .catch((error: unknown) => Sentry.captureException(error));
  }, [readModel, request]);
}
