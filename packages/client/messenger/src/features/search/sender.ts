import { useQuery } from "@tanstack/react-query";
import { nameParts, senderLabel, type NameParts } from "../../lib";
import { useReadModel } from "../../native/context";
import { profilesQuery } from "../../native/queries";
import { unopenedConnection } from "../../native/read-model";
import { profilesBySender } from "../conversation/senders";
import { useMediaImage } from "../media/api";
import type { SearchRow } from "./merge";

/** Who sent a matching message: the name the app gives them and their photo once it is read. */
export type ResultSender = {
  /** The name in its two roles: the number or contact name, and the "~push name" beside it (AD5-7). */
  name: NameParts;
  photo?: string;
  onPhotoError?: () => void;
};

/**
 * The sender of a matching message, read as a chat's own timeline reads its senders: the profile by the sender's
 * id (one read for all of a sender's matches, which share it), the name by the rule everywhere (`senderLabel`) and
 * the photo through `useMediaImage`. A chat search in a group leads each result with them (AD5-7).
 */
export function useResultSender(row: r<SearchRow>): ResultSender {
  const readModel = useReadModel();
  const { connection } = row;
  const { senderId } = row.match.event;
  const profiles = useQuery({
    ...profilesQuery(readModel, connection ?? unopenedConnection(row.network), [
      senderId,
    ]),
    enabled: connection !== undefined,
  });
  const profile = profilesBySender(profiles.data ?? []).get(senderId);
  const image = useMediaImage(connection ?? null, profile?.avatar ?? null);
  return {
    name: nameParts(senderLabel(senderId, profile)),
    ...(image.uri === null ? {} : { photo: image.uri }),
    onPhotoError: image.onError,
  };
}
