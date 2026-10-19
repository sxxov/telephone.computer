import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { usePaidAccount, usePaidGroup, type ReadyAccount } from "../api";
import { ConfirmHost } from "../../../ui/form/ConfirmHost";
import { FormScreen } from "../../../ui/form/FormScreen";
import { LeaveDeleteSection } from "../components/space/LeaveDeleteSection";
import { MembersSection } from "../components/space/MembersSection";
import { SharedChatsSection } from "../components/space/SharedChatsSection";
import { SpaceBannersSection } from "../components/space/SpaceBannersSection";
import { SpaceIconSection } from "../components/space/SpaceIconSection";
import { SpaceStatusSection } from "../components/space/SpaceStatusSection";
import { SpaceSyncSection } from "../components/space/SpaceSyncSection";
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
 * The Space as a native form below the bar (C132, C137): first its plan row,
 * with no heading; its banners (seats over the plan, history paused to save
 * usage, C134); how far its memories have come; its members under the one
 * "Invite people" row; its sync status (moved here from Settings); its icon,
 * the chats it shares and the way out. Searching (the bar's search field)
 * narrows the form to the shared chats. Confirmations are one native dialog
 * beside the form.
 */
function SpaceBody(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const { account, group } = props;
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  return (
    <ConfirmHost>
      <Stack.Screen options={{ title: group.name }} />
      {/* iOS: the search filters this Space's chats, so it sits under the title rather than in the bottom toolbar (ui.md 6.9). */}
      <Stack.SearchBar
        placeholder="Search chats"
        placement="stacked"
        autoCapitalize="none"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
      />
      <FormScreen grouped>
        {!searching && <SpaceStatusSection account={account} group={group} />}
        {!searching && <SpaceBannersSection group={group} />}
        {!searching && <MembersSection account={account} group={group} />}
        {!searching && <SpaceSyncSection group={group} />}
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
