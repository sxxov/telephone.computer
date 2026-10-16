import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../../../../ui/components/Text";
import {
  ScreenHeader,
  useHeaderInset,
} from "../../../../ui/shell/ScreenHeader";
import { useTheme } from "../../../../ui/theme/useTheme";

/**
 * The page of Settings: its groups on a scroll, under a large title on iOS and
 * a top app bar on Android. The header comes before the scroll on Android,
 * whose app bar takes its own row (after it, the bar was drawn at the bottom
 * of the screen), and after it on iOS, where it floats over the content.
 */
export function SettingsFrame(
  props: r<{ onBack: () => void; children: ReactNode }>,
) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderInset();
  const ios = theme.platform === "ios";
  const header = (
    <ScreenHeader
      {...(ios ? {} : { title: "Settings" })}
      leading={{
        label: "Back to chats",
        icon: "back",
        onPress: props.onBack,
      }}
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      {!ios && header}
      <ScrollView
        contentContainerStyle={{
          paddingTop: ios ? top : theme.space.lg,
          paddingHorizontal: theme.space.lg,
          paddingBottom: insets.bottom + theme.space.xxxl,
        }}
      >
        {ios && (
          <View
            style={{
              paddingHorizontal: theme.space.xs,
              paddingBottom: theme.space.xl,
            }}
          >
            <Text role="largeTitle" header>
              Settings
            </Text>
          </View>
        )}
        {props.children}
      </ScrollView>
      {ios && header}
    </View>
  );
}
