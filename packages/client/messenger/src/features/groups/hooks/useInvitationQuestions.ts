import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { dialogs } from "../../../ui/overlays/dialogs";
import { useFirstRunActive } from "../../auth/api";
import type { ReadyAccount } from "../api";
import type { ReceivedInvitation } from "../invitations";
import { invitationQuestion, joinAnswerText } from "../text";
import { useAnswerInvitation, useReceivedInvitations } from "./useInvitations";

/** The keys of the question's two choices; Not now is its cancel. */
const JOIN = "join";
const DECLINE = "decline";

/**
 * Asks about the invites waiting for the address this person signed in with
 * (C137), one at a time in the app's dialog once the phone is out of its
 * first run: Join opens the Space, Decline tells the owner's list, and Not
 * now asks again the next time the app opens. The next one is asked once
 * the answer to the last has been sent.
 */
export function useInvitationQuestions(account: ReadyAccount): void {
  const router = useRouter();
  const ready = !useFirstRunActive();
  const invitations = useReceivedInvitations(account, ready);
  const answer = useAnswerInvitation(account);
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const asked = invitations.find(
    (item: r<ReceivedInvitation>) => !later.has(item.invitationId),
  );
  const askedId =
    ready && !answer.isPending && asked !== undefined
      ? asked.invitationId
      : null;
  const respond = (invitation: r<ReceivedInvitation>, join: boolean) =>
    answer.mutate(
      { invitationId: invitation.invitationId, join },
      {
        onSuccess: (result) => {
          if ("groupId" in result) {
            router.push({
              pathname: "/groups/[id]",
              params: { id: result.groupId },
            });
            return;
          }
          const text = joinAnswerText(result.kind);
          if (text !== "")
            void dialogs.tell({ title: invitation.spaceName, message: text });
        },
        onError: (error: unknown) => Sentry.captureException(error),
      },
    );
  useEffect(() => {
    if (askedId === null || asked === undefined) return;
    const question = invitationQuestion(asked);
    void dialogs
      .choose({
        title: question.title,
        message: question.message,
        choices: [
          { key: JOIN, label: "Join" },
          { key: DECLINE, label: "Decline", tone: "destructive" },
        ],
        cancelLabel: "Not now",
      })
      .then((key: string | null) => {
        setLater((now: ReadonlySet<string>) => new Set([...now, askedId]));
        if (key !== null) respond(asked, key === JOIN);
      });
  }, [askedId]);
}
