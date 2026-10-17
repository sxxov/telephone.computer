import type { CanonicalChatRef } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert } from "react-native";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useReadModel } from "../../native/context";
import { readModelKeys } from "../../native/read-model";

/** One reaction tap: the message and its part, and the emoji, or null to take the account's reaction back. */
export type Reaction = {
  readonly messageId: string;
  readonly partId: string;
  readonly emoji: string | null;
};

/**
 * Reacts to a message, or takes the account's reaction back. The source can
 * decline or be out of reach: the person is told, since the menu has closed.
 * What the chat then shows is read again.
 */
export function useReactToMessage(
  account: r<LinkedLocalAccount>,
  chat: r<CanonicalChatRef>,
  chatKey: string,
) {
  const readModel = useReadModel();
  const cache = useQueryClient();
  const { connection } = account;
  return useMutation({
    mutationFn: async (reaction: r<Reaction>) => {
      const answer = await readModel.bridge.reactToMessage({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
        messageId: reaction.messageId,
        partId: reaction.partId,
        emoji: reaction.emoji,
      });
      if (answer.outcome !== "done")
        Alert.alert(
          "Couldn't react",
          answer.outcome === "unavailable"
            ? "The chat app isn't reachable right now. Try again in a moment."
            : "This chat can't take that reaction.",
        );
    },
    onError: (error: unknown) => {
      Sentry.captureException(error);
      Alert.alert("Couldn't react", "Something went wrong. Try again.");
    },
    onSettled: () =>
      cache.invalidateQueries({
        queryKey: readModelKeys.reactionsOf(connection, chatKey),
      }),
  });
}

/** One star tap: the message and its part, and whether it ends up starred. */
export type Star = {
  readonly messageId: string;
  readonly partId: string;
  readonly starred: boolean;
};

/**
 * Stars a message, or takes its star back. The source can decline or be out
 * of reach, which the person is told since the menu has closed.
 */
export function useStarMessage(
  account: r<LinkedLocalAccount>,
  chat: r<CanonicalChatRef>,
  chatKey: string,
) {
  const readModel = useReadModel();
  const cache = useQueryClient();
  const { connection } = account;
  return useMutation({
    mutationFn: async (star: r<Star>) => {
      const answer = await readModel.bridge.starMessage({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
        messageId: star.messageId,
        partId: star.partId,
        starred: star.starred,
      });
      if (answer.outcome !== "done")
        Alert.alert(
          star.starred
            ? "Couldn't star the message"
            : "Couldn't unstar the message",
          answer.outcome === "unavailable"
            ? "The chat app isn't reachable right now. Try again in a moment."
            : "This chat can't take that.",
        );
    },
    onError: (error: unknown) => {
      Sentry.captureException(error);
      Alert.alert(
        "Couldn't change the star",
        "Something went wrong. Try again.",
      );
    },
    onSettled: () =>
      cache.invalidateQueries({
        queryKey: readModelKeys.starsOf(connection, chatKey),
      }),
  });
}
