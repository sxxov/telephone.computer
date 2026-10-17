import type { ReadChatFeaturesResponse } from "@common/contracts/native/chat-features";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useQuery } from "@tanstack/react-query";
import { useReadModel } from "../../native/context";
import { chatFeaturesQuery } from "../../native/queries";
import {
  unopenedConnection,
  type ReadConnection,
} from "../../native/read-model";

/**
 * What one chat's source lets the person do in it (M14): the runtime's read
 * of the chat's room features and saved state, null until it answers. A change
 * naming the chat reads it again, so there is no polling. Chat settings and the
 * long-press menu both read it.
 */
export function useChatFeatureRead(
  connection: r<ReadConnection> | null,
  chatKey: string,
  chat: r<Pick<CanonicalChatRef, "accountId" | "conversationId">> | null,
): r<ReadChatFeaturesResponse> | null {
  const readModel = useReadModel();
  const query = useQuery({
    ...chatFeaturesQuery(
      readModel,
      connection ?? unopenedConnection("whatsapp"),
      chatKey,
      chat ?? { accountId: "-", conversationId: "-" },
    ),
    enabled: connection !== null && chat !== null,
  });
  return query.data ?? null;
}
