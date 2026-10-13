import { Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import { ALL_CHATS_ID } from "../../../data/groups";
import { FormScreen } from "../../account/components/Form";
import { LocalFilterScreen } from "./LocalFilterScreen";
import { PaidGroupScreen } from "./PaidGroupScreen";

/** All Chats is built in: local, undeletable, never upgraded (C46). */
function AllChatsScreen() {
  return (
    <FormScreen title="All Chats">
      <Stack.Screen options={{ title: "All Chats" }} />
      <Text>
        All Chats shows every chat on this phone. It stays on this phone and
        cannot be deleted, shared or turned into a paid group; create a new paid
        group under Account instead.
      </Text>
    </FormScreen>
  );
}

/** `groups/[id]`: a paid group, or a local filter with `kind=local`. */
export function GroupScreen() {
  const params = useLocalSearchParams<{ id: string; kind?: string }>();
  if (params.id === ALL_CHATS_ID) return <AllChatsScreen />;
  return params.kind === "local" ? (
    <LocalFilterScreen filterId={params.id} />
  ) : (
    <PaidGroupScreen groupId={params.id} />
  );
}
