import { View } from "react-native";
import { IconPicker } from "../../../../ui/components/IconPicker";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import { type ReadyAccount } from "../../api";
import { useSetGroupIcon } from "../../hooks/useSetGroupIcon";
import { chooseIcon, COLOR_OPTIONS, GLYPH_OPTIONS } from "../../icon";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";

/** The picker's circle on the Space screen: smaller than in the new Space flow. */
const SIZE = 72;

/** The Space's icon for its owner to change; nothing for anyone else. */
export function SpaceIconSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const theme = useTheme();
  const { group } = props;
  const set = useSetGroupIcon(props.account, group.groupId);
  if (group.role !== "owner" || group.status === "expired") return null;
  // The choice shows at once; the Space's own icon follows once the server has it.
  const value = set.isPending ? (set.variables ?? null) : (group.icon ?? null);
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <SectionHeader title="Space icon" />
      <IconPicker
        name={group.name}
        glyphs={GLYPH_OPTIONS}
        colors={COLOR_OPTIONS}
        value={value}
        size={SIZE}
        onChange={(choice) => chooseIcon(choice, (icon) => set.mutate(icon))}
      />
      {(set.isError || set.data === "not_authorized") && (
        <View style={{ paddingHorizontal: theme.space.xs }}>
          <Text role="caption" color="error">
            {set.isError
              ? errorText(set.error)
              : "Only the Space's owner can change its icon."}
          </Text>
        </View>
      )}
    </View>
  );
}
