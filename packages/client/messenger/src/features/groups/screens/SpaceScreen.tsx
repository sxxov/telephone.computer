import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { usePaidAccount, usePaidGroup, type ReadyAccount } from "../api";
import { ConfirmHost } from "../components/form/ConfirmHost";
import { FormScreen } from "../components/form/FormScreen";
import { InviteLinkSection } from "../components/space/InviteLinkSection";
import { InviteSection } from "../components/space/InviteSection";
import { IssuedInvitations } from "../components/space/IssuedInvitations";
import { LeaveDeleteSection } from "../components/space/LeaveDeleteSection";
import { MembersSection } from "../components/space/MembersSection";
import { SharedChatsSection } from "../components/space/SharedChatsSection";
import { SpaceBannersSection } from "../components/space/SpaceBannersSection";
import { SpaceIconSection } from "../components/space/SpaceIconSection";
import { SpaceStatusSection } from "../components/space/SpaceStatusSection";
import type { GroupItem } from "../requests";
import { accountText } from "../text";

/** A Space that cannot be shown: why, under the bar (which has the back button). */
function SpaceNotice(props: r<{ text: string; waiting: boolean }>) {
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

/**
 * The Space as a native form below the bar (C132): its banners (seats over the
 * plan, history paused to save usage, C134), its status, invitations,
 * members and icon, then the chats it shares in a section of their own, and
 * the way out. Searching (the bar's search field) narrows the form to the
 * shared chats. Confirmations are one native dialog beside the form.
 */
function SpaceBody(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const { account, group } = props;
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  return (
    <ConfirmHost>
      <Stack.Screen options={{ title: group.name }} />
      <Stack.SearchBar
        placeholder="Search chats"
        autoCapitalize="none"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
      />
      <FormScreen>
        {!searching && <SpaceBannersSection group={group} />}
        {!searching && <SpaceStatusSection account={account} group={group} />}
        {!searching && <InviteLinkSection account={account} group={group} />}
        {!searching && <InviteSection account={account} group={group} />}
        {!searching && <IssuedInvitations spaceName={group.name} />}
        {!searching && <MembersSection account={account} group={group} />}
        {!searching && <SpaceIconSection account={account} group={group} />}
        <SharedChatsSection account={account} group={group} query={query} />
        {!searching && <LeaveDeleteSection account={account} group={group} />}
      </FormScreen>
    </ConfirmHost>
  );
}

function ReadySpace(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  if (group === null)
    return (
      <SpaceNotice
        text={settled ? "This Space is not in your Spaces." : "Loading Space…"}
        waiting={!settled}
      />
    );
  return <SpaceBody account={props.account} group={group} />;
}

/** `groups/[id]`: one Space, its members and the chats it shares. */
export function SpaceScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const paid = usePaidAccount();
  return paid.kind === "ready" ? (
    <ReadySpace account={paid.account} groupId={params.id} />
  ) : (
    <SpaceNotice text={accountText(paid.kind)} waiting={false} />
  );
}
