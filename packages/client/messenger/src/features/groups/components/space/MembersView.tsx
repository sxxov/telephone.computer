import { Avatar } from "../../../../ui/components/Avatar";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormNavRow } from "../../../../ui/form/FormNavRow";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { MemberRow } from "../../members";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import {
  TRY_AGAIN,
  couldNotRead,
  reading,
  showMore,
} from "../../../../lib/copy";

export type MembersViewProps = {
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
  rows: readonly r<MemberRow>[];
  /** A further page of members exists. */
  more: { loading: boolean; onLoad: () => void } | null;
  /** Opens what the viewer may do with a member (a tap on the row). */
  onMember: (member: r<MemberRow>) => void;
  /** Asks to remove a member (the iOS swipe): the screen confirms first. */
  onRemove: (member: r<MemberRow>) => void;
  /** The answer to the last change, or "". */
  status: string;
  /** Opens the invite page (C137), for the owner or an admin of a Space that can admit people; null otherwise. */
  onInvite: (() => void) | null;
};

/** Whether the viewer may do anything with this member. */
function actionable(member: r<MemberRow>): boolean {
  return member.makeRole !== null || member.removable;
}

/**
 * The Space's members, newest first, as rows the platform draws, under the one
 * "Invite people" row that opens the invite page (C137). A member the
 * viewer can change opens the list of what they may do (and iOS swipes to
 * Remove). The list is read a page at a time: on iOS the last row reading the
 * next page as it scrolls into view, and on Android, whose list reports no
 * scrolling to the app, a "Show more members" row that asks for it.
 */
export function MembersView(props: r<MembersViewProps>) {
  const ios = useTheme().platform === "ios";
  const { more } = props;
  const last = props.rows.length - 1;
  return (
    <FormSection title="Members">
      {props.onInvite !== null && (
        <FormNavRow
          tint
          title="Invite people"
          leading={<IconTile icon="invite" tone="tint" />}
          onPress={props.onInvite}
        />
      )}
      {props.state === "loading" && <FormRow title={reading("members")} busy />}
      {props.state === "failed" && (
        <FormRow title={couldNotRead("the members")} tone="destructive" />
      )}
      {props.state === "failed" && (
        <FormRow tone="tint" title={TRY_AGAIN} onPress={props.onRetry} />
      )}
      {props.rows.map((row: r<MemberRow>, index: number) => (
        <FormRow
          key={row.memberTenantId}
          title={row.name}
          subtitle={row.subtitle}
          leading={
            <Avatar name={row.name} seed={row.memberTenantId} size={40} />
          }
          {...(actionable(row) ? { onPress: () => props.onMember(row) } : {})}
          {...(row.removable
            ? {
                swipe: [
                  {
                    label: "Remove",
                    destructive: true,
                    onPress: () => props.onRemove(row),
                  },
                ],
              }
            : {})}
          {...(ios && index === last && more !== null && !more.loading
            ? { onAppear: more.onLoad }
            : {})}
          accessibilityLabel={
            actionable(row)
              ? `${row.name}, ${row.subtitle}. Opens what you can do`
              : `${row.name}, ${row.subtitle}`
          }
        />
      ))}
      {!ios && more !== null && (
        <FormRow
          tone="tint"
          title={more.loading ? reading("members") : showMore("members")}
          busy={more.loading}
          disabled={more.loading}
          onPress={more.onLoad}
        />
      )}
      {props.status !== "" && (
        <FormRow title={props.status} tone="destructive" />
      )}
    </FormSection>
  );
}
