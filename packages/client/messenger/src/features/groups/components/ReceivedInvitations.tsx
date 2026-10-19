import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ConfirmDialog } from "../../../ui/components/ConfirmDialog";
import { tellOutcome } from "../../../ui/form/actions";
import { nativeActions } from "../../../ui/form/native-actions";
import { useTheme } from "../../../ui/theme/useTheme";
import { useFirstRunActive } from "../../auth/api";
import type { ReadyAccount } from "../api";
import {
  useAnswerInvitation,
  useReceivedInvitations,
} from "../hooks/useInvitations";
import type { ReceivedInvitation } from "../invitations";
import { invitationQuestion, joinAnswerText } from "../text";

/**
 * The invites waiting for the address this person signed in with (C137), asked one at a time in the system's
 * dialog once the phone is out of its first run: Join opens the Space, Decline tells the owner's list, and Not now
 * asks again the next time the app opens. It draws nothing else.
 */
export function ReceivedInvitations(props: r<{ account: ReadyAccount }>) {
  const { account } = props;
  const router = useRouter();
  const android = useTheme().platform === "android";
  const ready = !useFirstRunActive();
  const invitations = useReceivedInvitations(account, ready);
  const answer = useAnswerInvitation(account);
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const asked = invitations.find(
    (item: r<ReceivedInvitation>) => !later.has(item.invitationId),
  );
  if (!ready || asked === undefined) return null;
  const put = (invitationId: string) =>
    setLater((now: ReadonlySet<string>) => new Set([...now, invitationId]));
  const respond = (join: boolean) => {
    put(asked.invitationId);
    answer.mutate(
      { invitationId: asked.invitationId, join },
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
          if (text !== "") tellOutcome(nativeActions, asked.spaceName, text);
        },
        onError: (error: unknown) => Sentry.captureException(error),
      },
    );
  };
  const question = invitationQuestion(asked);
  const join = { label: "Join", onPress: () => respond(true) };
  const decline = {
    label: "Decline",
    tone: "destructive" as const,
    onPress: () => respond(false),
  };
  return (
    <ConfirmDialog
      visible={!answer.isPending}
      title={question.title}
      message={question.message}
      // M3 dialogs end with the confirming action (Not now, Decline, Join); iOS lists the preferred action first.
      actions={android ? [decline, join] : [join, decline]}
      cancelLabel="Not now"
      onCancel={() => put(asked.invitationId)}
    />
  );
}
