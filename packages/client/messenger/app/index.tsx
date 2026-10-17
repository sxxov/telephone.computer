import { Redirect } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useEntry } from "../src/features/auth/entry";
import { firstRun } from "../src/features/auth/first-run";
import { useTheme } from "../src/ui/theme/useTheme";

/**
 * Where the app opens. It decides before it draws anything, so a phone that
 * is signed out goes to the welcome screen and never shows Chats first: Chats
 * for a returning person, the first run for a new one.
 */
export default function Index() {
  const theme = useTheme();
  const { entry } = useEntry(false);
  const target = entry.kind === "go" ? entry.path : null;
  useEffect(() => {
    if (target !== null) firstRun.begin();
  }, [target]);
  if (entry.kind === "wait")
    return (
      <View style={{ flex: 1, backgroundColor: theme.tokens.backgroundList }} />
    );
  return <Redirect href={target ?? "/chats"} />;
}
