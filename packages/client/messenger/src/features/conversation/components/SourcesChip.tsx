import { Pressable, View } from "react-native";
import { Chip } from "../../../ui/components/Chip";
import { Icon } from "../../../ui/components/Icon";
import { pressFeedback } from "../../../ui/components/press";
import { useTheme } from "../../../ui/theme/useTheme";

export type SourcesChipProps = {
  /** "From 3 memories". */
  caption: string;
  /**
   * Opens the sources of the memory the suggestion came from. Null when the
   * chip only counts: the model does not name the memories an option drew on,
   * so there is a memory to open only when exactly one was read.
   */
  onOpen: (() => void) | null;
  /** The press opens a menu of the memories, not their sources: what a screen reader says it does. */
  menu?: boolean;
};

/**
 * The memories a suggestion came from: the Memory symbol and the caption in
 * the tint chip. A chip that opens the sources is a button with press
 * feedback and a full touch target around the 24 pt chip (the platform's 44
 * pt or 48 dp), whose accessibility label says where it goes.
 */
export function SourcesChip(props: r<SourcesChipProps>) {
  const theme = useTheme();
  const chip = (
    <Chip
      label={props.caption}
      tone="tint"
      leading={<Icon name="memory" size={14} color="primary" />}
    />
  );
  if (props.onOpen === null) return <View>{chip}</View>;
  return (
    <View style={{ alignSelf: "flex-start" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.caption}. ${props.menu === true ? "Lists its memories" : "Opens its sources"}`}
        onPress={props.onOpen}
        {...pressFeedback(theme, {
          minWidth: theme.size.hit,
          minHeight: theme.size.hit,
          justifyContent: "center",
          alignItems: "flex-start",
          borderRadius: theme.size.hit / 2,
        })}
      >
        {chip}
      </Pressable>
    </View>
  );
}
