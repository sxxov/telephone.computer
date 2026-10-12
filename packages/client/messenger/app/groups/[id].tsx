import { Redirect } from "expo-router";

// Paid groups are still managed under Account; M2d puts the group screen on
// this route. Until then a group link lands there.
export default function Group() {
  return <Redirect href="/settings" />;
}
