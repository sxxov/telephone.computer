import { useRouter } from "expo-router";
import { View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { FirstSpaceArt } from "../components/Illustrations";
import { firstRun, pathAfter } from "../first-run";

/** Where "Create Space" goes: the new Space flow. */
const NEW_SPACE_PATH = "/groups/new";

/**
 * FTUE10, "First Space": what a Space is, with a preview. "Create Space" opens
 * the new Space flow, which carries on from here; "Maybe later" goes to the
 * last page.
 */
export function FirstSpaceScreen() {
  const router = useRouter();
  const theme = useTheme();
  return (
    <FirstRunPage
      title="First Space"
      subtitle="A Space shares memories from chats you choose with family or teammates."
      illustration={<FirstSpaceArt />}
      actions={{
        primary: {
          label: "Create Space",
          onPress: () => {
            // The record keeps that the first run ended here, so the new Space shows the first run's notice.
            firstRun.finish("first-space");
            router.push(NEW_SPACE_PATH);
          },
        },
        secondary: {
          label: "Maybe later",
          onPress: () => router.push(pathAfter("first-space")),
        },
      }}
    >
      <View style={{ marginTop: theme.space.sm }}>
        <Text role="caption" color="mutedForeground" center>
          Not ready? Add a Space any time with the Plus icon after your chat
          tabs.
        </Text>
      </View>
    </FirstRunPage>
  );
}
