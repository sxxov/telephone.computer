import { useLocalSearchParams } from "expo-router";
import { PaidGroupScreen } from "./PaidGroupScreen";

/** `groups/[id]`: one paid group. */
export function GroupScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  return <PaidGroupScreen groupId={params.id} />;
}
