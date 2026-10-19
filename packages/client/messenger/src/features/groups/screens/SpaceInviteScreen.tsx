import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Text } from "../../../ui/components/Text";
import { ConfirmHost } from "../../../ui/form/ConfirmHost";
import { FormScreen } from "../../../ui/form/FormScreen";
import { useBar } from "../../../ui/shell/ShellStack";
import { useTheme } from "../../../ui/theme/useTheme";
import { usePaidAccount, usePaidGroup, type ReadyAccount } from "../api";
import { ActiveLinksView } from "../components/invite/ActiveLinksView";
import { InviteSections } from "../components/invite/InviteSections";
import { useSpaceInvitePage } from "../hooks/useSpaceInvitePage";
import type { GroupItem } from "../requests";
import { accountText, INVITE_TITLE } from "../text";

/** When a Space's invites go out (C137), said under the addresses. */
const SPACE_INVITE_FOOTER =
  "Invites go out as you add them. Each person sees theirs in the app when they sign in with that address.";

function Notice(props: r<{ text: string; waiting: boolean }>) {
  const theme = useTheme();
  return (
    <View style={{ padding: theme.space.xl }}>
      {props.waiting ? (
        <ActivityLabel label={props.text} />
      ) : (
        <Text role="body" color="mutedForeground">
          {props.text}
        </Text>
      )}
    </View>
  );
}

function InvitePage(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const page = useSpaceInvitePage(props.account, props.group);
  if (!page.allowed)
    return (
      <Notice
        text="Only the Space's owner or an admin can invite people while it is paid."
        waiting={false}
      />
    );
  return (
    <FormScreen grouped>
      <InviteSections
        addresses={page.addresses}
        onAdd={page.onAdd}
        onRemove={page.onRemove}
        emailError={page.emailError}
        adding={page.adding}
        footer={SPACE_INVITE_FOOTER}
        onShareLink={page.onShareLink}
        linkBusy={page.linkBusy}
        status={page.status}
        onUpgrade={page.onUpgrade}
      />
      <ActiveLinksView {...page.links} />
    </FormScreen>
  );
}

function ReadyInvite(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  if (group === null)
    return (
      <Notice
        text={settled ? "This Space is not in your Spaces." : "Loading Space…"}
        waiting={!settled}
      />
    );
  return <InvitePage account={props.account} group={group} />;
}

/**
 * `groups/invite?groupId=…`: a Space's invite page, the same page as the new Space flow's (C137), opened by
 * "Invite people" on the Space. Here an address is invited as it is added.
 */
export function SpaceInviteScreen() {
  const params = useLocalSearchParams<{ groupId?: string }>();
  const paid = usePaidAccount();
  // The route is declared nowhere else, so its bar is set here, a form's as the Space's: Google's Settings look on
  // Android, and on iOS the transparent bar the form scrolls under, never an opaque white one (DR-15, `d3063726`).
  const bar = useBar();
  return (
    <ConfirmHost>
      <Stack.Screen options={{ title: INVITE_TITLE, ...bar.form }} />
      {paid.kind === "ready" ? (
        <ReadyInvite account={paid.account} groupId={params.groupId ?? ""} />
      ) : (
        <Notice text={accountText(paid.kind)} waiting={false} />
      )}
    </ConfirmHost>
  );
}
