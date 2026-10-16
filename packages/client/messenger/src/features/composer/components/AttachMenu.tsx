import { Pressable, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import type { IconName } from "../../../ui/icons";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import type { AttachChoice } from "../attachment";

const CHOICES: readonly {
  choice: AttachChoice;
  label: string;
  icon: IconName;
}[] = [
  { choice: "photo", label: "Photo", icon: "photo" },
  { choice: "file", label: "File", icon: "document" },
  { choice: "location", label: "Location", icon: "location" },
];

/**
 * What the attach button offers: a photo, a file, or where the person is,
 * each only when the chat takes that kind (the runtime's read of its room
 * features, M15).
 */
export function AttachMenu(
  props: r<{
    choices: readonly AttachChoice[];
    onChoose: (choice: AttachChoice) => void;
  }>,
) {
  const theme = useTheme();
  const offered = CHOICES.filter(({ choice }) =>
    props.choices.includes(choice),
  );
  return (
    <View>
      {offered.map(({ choice, label, icon }) => (
        <Pressable
          key={choice}
          accessibilityRole="button"
          accessibilityLabel={`Attach ${label.toLowerCase()}`}
          onPress={() => props.onChoose(choice)}
          style={{
            minHeight: HIT_TARGET,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.md,
            paddingHorizontal: theme.space.md,
          }}
        >
          <Icon name={icon} size={20} color="tint" />
          <Text role="body">{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
