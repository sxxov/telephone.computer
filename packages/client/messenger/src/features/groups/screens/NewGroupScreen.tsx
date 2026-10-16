import { Stack, useRouter } from "expo-router";
import { View } from "react-native";
import { PrimaryButton } from "../../../ui/components/PrimaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

/**
 * Where the carousel's New Space button leads until the creation steps are
 * built: the route is stable, and paid groups are still created under Settings.
 */
export function NewGroupScreen() {
  const router = useRouter();
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        gap: theme.space.md,
        padding: theme.space.xl,
        backgroundColor: theme.colors.page,
      }}
    >
      <Stack.Screen options={{ title: "Create a Space" }} />
      <Text role="largeTitle" header>
        Create a Space
      </Text>
      <Text role="body" color="labelSecondary">
        A Space shares memories from the chats you choose with the people you
        invite. Your messages stay on your phone.
      </Text>
      <Text role="body" color="labelSecondary">
        For now, create a Space in Settings.
      </Text>
      <PrimaryButton
        label="Open Settings"
        onPress={() => router.replace("/settings")}
        layout={{ marginTop: theme.space.lg }}
      />
    </View>
  );
}
