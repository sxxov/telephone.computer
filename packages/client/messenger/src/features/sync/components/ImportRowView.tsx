import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { NetworkTile } from "../../../ui/components/NetworkTile";
import { ProgressBar } from "../../../ui/components/ProgressBar";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ImportRow } from "../import-progress";

/** One network's import: its tile and name, how far along, and the counts under it. */
export function ImportRowView(props: r<{ row: ImportRow }>) {
  const theme = useTheme();
  const { row } = props;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: theme.space.lg - 2,
        paddingHorizontal: theme.space.lg,
        paddingVertical: theme.space.md + 2,
      }}
    >
      <NetworkTile network={row.network} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View
          style={{
            minHeight: 22,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: theme.space.sm,
          }}
        >
          <Text role="body">{row.name}</Text>
          {row.state === "done" ? (
            <Icon name="check" size={18} color="tint" label="Imported" />
          ) : (
            <Text role="callout" color="labelSecondary">
              {row.right}
            </Text>
          )}
        </View>
        <Text role="caption" color="labelSecondary">
          {row.status}
        </Text>
        <ProgressBar
          value={row.fraction}
          label={`${row.name} import progress`}
          layout={{ marginTop: theme.space.sm }}
        />
      </View>
    </View>
  );
}
